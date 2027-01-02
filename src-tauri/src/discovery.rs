// mDNS discovery for Echo / NeriPlayer LAN Listen Together rooms (protocol v9).
// Android NSD and iOS NetService advertise _neriplayer._tcp.local PTR, SRV, TXT and A records.
// Fixes:
// 1. Set QU bit (0x8001) on mDNS PTR query so responders can unicast back immediately.
// 2. Join multicast group 224.0.0.251 on port 5353 (SO_REUSEADDR / SO_REUSEPORT) to also receive
//    multicast responses from responders that ignore QU.
// 3. Enumerate all active non-loopback private IPv4 interfaces so multi-NIC hosts (Windows Wi-Fi +
//    WSL/Hyper-V/VPN adapters) transmit queries and join multicast on every LAN adapter.
use serde::Serialize;
use socket2::{Domain, Protocol, Socket, Type};
use std::{
    collections::HashMap,
    net::{IpAddr, Ipv4Addr, SocketAddr, SocketAddrV4},
    time::Duration,
};
use tokio::{
    net::UdpSocket,
    time::{timeout_at, Instant},
};

const SERVICE: &str = "_neriplayer._tcp.local";
const MDNS_ADDR: Ipv4Addr = Ipv4Addr::new(224, 0, 0, 251);
const MDNS_PORT: u16 = 5353;

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct Room {
    pub id: String,
    pub name: String,
    pub address: String,
}

#[derive(Default)]
struct Records {
    services: Vec<String>,
    ports: HashMap<String, (u16, String)>,
    txt: HashMap<String, HashMap<String, String>>,
    a_records: HashMap<String, Ipv4Addr>,
}

/// Build an RFC 6762 mDNS PTR query packet.
/// When `qu` is true, QCLASS has bit 15 set (0x8001) to request unicast responses.
fn build_ptr_query(service: &str, qu: bool) -> Vec<u8> {
    let mut pkt = Vec::with_capacity(64);
    // Header: ID=0, Flags=0, QDCOUNT=1, ANCOUNT=0, NSCOUNT=0, ARCOUNT=0
    pkt.extend_from_slice(&[0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
    for label in service.split('.').filter(|s| !s.is_empty()) {
        let bytes = label.as_bytes();
        pkt.push(bytes.len() as u8);
        pkt.extend_from_slice(bytes);
    }
    pkt.push(0);
    // QTYPE = PTR (12)
    pkt.extend_from_slice(&12u16.to_be_bytes());
    // QCLASS = IN (0x0001) | optional QU bit (0x8000)
    let qclass: u16 = if qu { 0x8001 } else { 0x0001 };
    pkt.extend_from_slice(&qclass.to_be_bytes());
    pkt
}

fn word(data: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_be_bytes(data.get(at..at + 2)?.try_into().ok()?))
}

fn name(data: &[u8], at: &mut usize) -> Option<String> {
    let mut value = String::new();
    let mut pos = *at;
    let mut jumped = false;
    for _ in 0..64 {
        let size = *data.get(pos)? as usize;
        if size == 0 {
            if !jumped {
                *at = pos + 1;
            }
            return Some(value);
        }
        if size & 192 == 192 {
            if !jumped {
                *at = pos + 2;
            }
            let next = (word(data, pos)? & 0x3fff) as usize;
            if next >= pos {
                return None;
            }
            pos = next;
            jumped = true;
        } else {
            if size > 63 || value.len() + size > 255 {
                return None;
            }
            pos += 1;
            if !value.is_empty() {
                value.push('.');
            }
            value.push_str(std::str::from_utf8(data.get(pos..pos + size)?).ok()?);
            pos += size;
        }
    }
    None
}

impl Records {
    fn read(&mut self, data: &[u8]) -> Option<()> {
        if word(data, 2)? & 0x8000 == 0 {
            return None;
        }
        let mut at = 12;
        for _ in 0..word(data, 4)? {
            name(data, &mut at)?;
            at += 4;
        }
        let count = word(data, 6)? as usize + word(data, 8)? as usize + word(data, 10)? as usize;
        for _ in 0..count {
            let owner = name(data, &mut at)?;
            let owner_lc = owner.to_ascii_lowercase();
            let kind = word(data, at)?;
            let length = word(data, at + 8)? as usize;
            at += 10;
            let r = data.get(at..at + length)?;
            match kind {
                // PTR
                12 if owner_lc == SERVICE => {
                    let mut start = at;
                    let service = name(data, &mut start)?;
                    let service_lc = service.to_ascii_lowercase();
                    if service_lc.ends_with(SERVICE) && !self.services.contains(&service_lc) {
                        self.services.push(service_lc);
                    }
                }
                // SRV: priority(2), weight(2), port(2), target(name)
                33 if owner_lc.ends_with(SERVICE) => {
                    let port = word(r, 4)?;
                    let mut target_at = at + 6;
                    let target = name(data, &mut target_at)
                        .map(|t| t.to_ascii_lowercase())
                        .unwrap_or_default();
                    self.ports.insert(owner_lc, (port, target));
                }
                // TXT
                16 if owner_lc.ends_with(SERVICE) => {
                    let mut txt = HashMap::new();
                    let mut i = 0;
                    while i < r.len() {
                        let n = r[i] as usize;
                        i += 1;
                        if let Some((k, v)) =
                            std::str::from_utf8(r.get(i..i + n)?).ok()?.split_once('=')
                        {
                            txt.insert(k.to_owned(), v.to_owned());
                        }
                        i += n;
                    }
                    self.txt.insert(owner_lc, txt);
                }
                // A (IPv4)
                1 if r.len() == 4 => {
                    let ip = Ipv4Addr::new(r[0], r[1], r[2], r[3]);
                    if ip.is_private() {
                        self.a_records.insert(owner_lc, ip);
                    }
                }
                _ => {}
            }
            at += length;
        }
        Some(())
    }

    fn rooms(&self, source_ip: Ipv4Addr) -> Vec<Room> {
        self.services
            .iter()
            .filter_map(|service| {
                let attrs = self.txt.get(service)?;
                let (port, target) = self.ports.get(service)?;
                let id = attrs.get("room")?;
                if *port == 0
                    || attrs.get("version")? != "9"
                    || id.is_empty()
                    || id.encode_utf16().count() > 64
                {
                    return None;
                }
                let host_ip = self
                    .a_records
                    .get(target)
                    .copied()
                    .filter(|ip| ip.is_private())
                    .unwrap_or(source_ip);
                if !host_ip.is_private() {
                    return None;
                }
                let label = attrs.get("name").unwrap_or(service).chars().take(24).collect();
                Some(Room {
                    id: id.clone(),
                    name: label,
                    address: format!("{host_ip}:{port}"),
                })
            })
            .collect()
    }
}

/// Enumerate all active non-loopback private IPv4 interfaces on this host.
fn local_ipv4_interfaces() -> Vec<Ipv4Addr> {
    let mut addrs: Vec<Ipv4Addr> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter(|iface| !iface.is_loopback())
        .filter_map(|iface| match iface.addr {
            if_addrs::IfAddr::V4(v4) if v4.ip.is_private() => Some(v4.ip),
            _ => None,
        })
        .collect();
    addrs.sort();
    addrs.dedup();
    if addrs.is_empty() {
        addrs.push(Ipv4Addr::UNSPECIFIED);
    }
    addrs
}

/// Bind a reusable UDP socket on 0.0.0.0:5353 and join the mDNS multicast group on every interface.
fn bind_multicast_listener(ifaces: &[Ipv4Addr]) -> Option<UdpSocket> {
    let sock = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)).ok()?;
    let _ = sock.set_reuse_address(true);
    #[cfg(all(
        unix,
        not(target_os = "solaris"),
        not(target_os = "illumos"),
        not(target_os = "cygwin")
    ))]
    {
        let _ = sock.set_reuse_port(true);
    }
    sock.bind(&SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, MDNS_PORT).into())
        .ok()?;
    let _ = sock.set_multicast_ttl_v4(255);
    let _ = sock.set_multicast_loop_v4(true);
    for iface in ifaces {
        let _ = sock.join_multicast_v4(&MDNS_ADDR, iface);
    }
    let _ = sock.set_nonblocking(true);
    let std_sock: std::net::UdpSocket = sock.into();
    UdpSocket::from_std(std_sock).ok()
}

/// Bind an ephemeral UDP socket pinned to a specific IPv4 interface for sending QU queries and
/// receiving unicast responses on that NIC.
fn bind_interface_sender(iface: Ipv4Addr) -> Option<UdpSocket> {
    let sock = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)).ok()?;
    let _ = sock.set_reuse_address(true);
    sock.bind(&SocketAddrV4::new(iface, 0).into()).ok()?;
    let _ = sock.set_multicast_ttl_v4(255);
    if !iface.is_unspecified() {
        let _ = sock.set_multicast_if_v4(&iface);
    }
    let _ = sock.join_multicast_v4(&MDNS_ADDR, &iface);
    let _ = sock.set_nonblocking(true);
    let std_sock: std::net::UdpSocket = sock.into();
    UdpSocket::from_std(std_sock).ok()
}

async fn drain_socket(sock: &UdpSocket, until: Instant) -> Vec<(Ipv4Addr, Vec<u8>)> {
    let mut packets = Vec::new();
    let mut buf = [0u8; 9000];
    for _ in 0..128 {
        let Ok(res) = timeout_at(until, sock.recv_from(&mut buf)).await else {
            break;
        };
        let Ok((n, addr)) = res else {
            break;
        };
        if let IpAddr::V4(ip) = addr.ip() {
            if ip.is_private() && addr.port() == MDNS_PORT {
                packets.push((ip, buf[..n].to_vec()));
            }
        }
    }
    packets
}

#[tauri::command]
pub async fn discover_lan() -> Result<Vec<Room>, String> {
    let ifaces = local_ipv4_interfaces();
    let senders: Vec<UdpSocket> = ifaces
        .iter()
        .filter_map(|&ip| bind_interface_sender(ip))
        .collect();
    let multicast_listener = bind_multicast_listener(&ifaces);

    if senders.is_empty() && multicast_listener.is_none() {
        return Err("无法初始化局域网 mDNS 发现套接字，请检查网络或防火墙权限".into());
    }

    let query_qu = build_ptr_query(SERVICE, true);
    let mdns_dest = SocketAddr::V4(SocketAddrV4::new(MDNS_ADDR, MDNS_PORT));
    let mut records: HashMap<Ipv4Addr, Records> = HashMap::new();

    for _round in 0..2 {
        let mut sent_any = false;
        for sock in &senders {
            if sock.send_to(&query_qu, mdns_dest).await.is_ok() {
                sent_any = true;
            }
        }
        if let Some(mcast) = &multicast_listener {
            if mcast.send_to(&query_qu, mdns_dest).await.is_ok() {
                sent_any = true;
            }
        }
        if !sent_any {
            return Err("发送局域网 mDNS 发现请求失败，请检查网络连接或防火墙设置".into());
        }

        let until = Instant::now() + Duration::from_millis(950);
        let mut tasks = Vec::new();
        for sock in &senders {
            tasks.push(drain_socket(sock, until));
        }
        if let Some(mcast) = &multicast_listener {
            tasks.push(drain_socket(mcast, until));
        }
        // Concurrently wait for all NIC sockets + multicast 5353 listener until deadline.
        for batch in join_all_batches(tasks).await {
            for (ip, packet) in batch {
                records.entry(ip).or_default().read(&packet);
            }
        }
    }

    let mut rooms: Vec<Room> = records
        .into_iter()
        .flat_map(|(ip, rec)| rec.rooms(ip))
        .collect();
    rooms.sort_by(|a, b| a.id.cmp(&b.id).then(a.address.cmp(&b.address)));
    rooms.dedup_by(|a, b| a.id == b.id);
    Ok(rooms)
}

async fn join_all_batches<F>(futures: Vec<F>) -> Vec<Vec<(Ipv4Addr, Vec<u8>)>>
where
    F: std::future::Future<Output = Vec<(Ipv4Addr, Vec<u8>)>>,
{
    let mut out = Vec::with_capacity(futures.len());
    let mut pinned: Vec<_> = futures.into_iter().map(Box::pin).collect();
    let mut done = vec![false; pinned.len()];
    let mut remaining = pinned.len();
    out.resize_with(pinned.len(), Vec::new);

    std::future::poll_fn(|cx| {
        for (idx, fut) in pinned.iter_mut().enumerate() {
            if done[idx] {
                continue;
            }
            if let std::task::Poll::Ready(val) = fut.as_mut().poll(cx) {
                out[idx] = val;
                done[idx] = true;
                remaining -= 1;
            }
        }
        if remaining == 0 {
            std::task::Poll::Ready(())
        } else {
            std::task::Poll::Pending
        }
    })
    .await;

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ptr_query_sets_qu_bit_and_encodes_service_name() {
        let q = build_ptr_query(SERVICE, true);
        // Header (12 bytes) + _neriplayer._tcp.local (24 bytes) + QTYPE (2) + QCLASS (2) = 40
        assert_eq!(q.len(), 40);
        assert_eq!(&q[q.len() - 4..], &[0x00, 0x0c, 0x80, 0x01]);
        let q_qm = build_ptr_query(SERVICE, false);
        assert_eq!(&q_qm[q_qm.len() - 4..], &[0x00, 0x0c, 0x00, 0x01]);
    }

    #[test]
    fn ptr_srv_txt_a_records_and_loop_guard() {
        assert!(name(&[192, 0], &mut 0).is_none());

        // Response containing PTR, SRV (target host.local -> port 8080), TXT (version=9, room=A, name=Phone), and A (192.168.1.99)
        let mut packet = b"\0\0\x84\0\0\0\0\x04\0\0\0\0\x0b_neriplayer\x04_tcp\x05local\0".to_vec();
        // PTR -> X._neriplayer._tcp.local
        packet.extend_from_slice(b"\0\x0c\0\x01\0\0\0\x78\0\x04\x01X\xc0\x0c");
        // SRV -> X._neriplayer._tcp.local, port 8080 (0x1f90), target host.local
        packet.extend_from_slice(b"\x01X\xc0\x0c\0\x21\0\x01\0\0\0\x78\0\x12\0\0\0\0\x1f\x90\x04host\x05local\0");
        // TXT -> version=9, room=A, name=Phone
        packet.extend_from_slice(b"\x01X\xc0\x0c\0\x10\0\x01\0\0\0\x78\0\x1c\x09version=9\x06room=A\x0aname=Phone");
        // A -> host.local = 192.168.1.99
        packet.extend_from_slice(b"\x04host\x05local\0\0\x01\0\x01\0\0\0\x78\0\x04\xc0\xa8\x01\x63");

        let mut records = Records::default();
        records.read(&packet).unwrap();
        let rooms = records.rooms(Ipv4Addr::new(192, 168, 1, 2));
        assert_eq!(rooms.len(), 1);
        assert_eq!(rooms[0].id, "A");
        assert_eq!(rooms[0].name, "Phone");
        assert_eq!(rooms[0].address, "192.168.1.99:8080");
    }

    #[test]
    fn fallback_to_source_ip_when_no_a_record() {
        let mut packet = b"\0\0\x84\0\0\0\0\x03\0\0\0\0\x0b_neriplayer\x04_tcp\x05local\0".to_vec();
        packet.extend_from_slice(b"\0\x0c\0\x01\0\0\0\x78\0\x04\x01X\xc0\x0c");
        packet.extend_from_slice(b"\x01X\xc0\x0c\0\x21\0\x01\0\0\0\x78\0\x08\0\0\0\0\x1f\x90\xc0\x0c");
        packet.extend_from_slice(b"\x01X\xc0\x0c\0\x10\0\x01\0\0\0\x78\0\x11\x09version=9\x06room=A");
        let mut records = Records::default();
        records.read(&packet).unwrap();
        let rooms = records.rooms(Ipv4Addr::new(192, 168, 1, 2));
        assert_eq!(rooms[0].address, "192.168.1.2:8080");
    }
}
