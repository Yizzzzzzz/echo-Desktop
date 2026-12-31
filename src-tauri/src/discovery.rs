// Bonjour legacy unicast query from an ephemeral port. Android NSD and
// iOS NetService advertise the same _neriplayer._tcp.local PTR and TXT.
use std::{collections::HashMap, net::Ipv4Addr, time::Duration};
use serde::Serialize;
use tokio::{net::UdpSocket, time::{Instant,timeout_at}};

const SERVICE: &str = "_neriplayer._tcp.local";
#[derive(Serialize, Debug)]
pub struct Room { id: String, name: String, address: String }
#[derive(Default)]
struct Records {
    services: Vec<String>,
    ports: HashMap<String, u16>,
    txt: HashMap<String, HashMap<String,String>>,
}

fn word(data: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_be_bytes(data.get(at..at+2)?.try_into().ok()?))
}
fn name(data: &[u8], at: &mut usize) -> Option<String> {
    let mut value = String::new();
    let mut pos = *at;
    let mut jumped = false;
    for _ in 0..64 {
        let size = *data.get(pos)? as usize;
        if size == 0 {
            if !jumped { *at = pos + 1; }
            return Some(value);
        }
        if size & 192 == 192 {
            if !jumped { *at = pos + 2; }
            let next = (word(data,pos)? & 0x3fff) as usize;
            if next >= pos { return None; }
            pos = next;
            jumped = true;
        } else {
            if size > 63 || value.len()+size > 255 {return None;}
            pos += 1;
            if !value.is_empty() {value.push('.');}
            value.push_str(std::str::from_utf8(data.get(pos..pos+size)?).ok()?);
            pos += size;
        }
    }
    None
}
impl Records {
    fn read(&mut self, data: &[u8]) -> Option<()> {
        if word(data,2)? & 0x8000 == 0 {return None;}
        let mut at = 12;
        for _ in 0..word(data,4)? {name(data,&mut at)?; at += 4;}
        let count = word(data,6)? as usize + word(data,8)? as usize + word(data,10)? as usize;
        for _ in 0..count {
            let owner = name(data,&mut at)?;
            let kind = word(data,at)?;
            let length = word(data,at+8)? as usize;
            at += 10;
            let r = data.get(at..at+length)?;
            match kind {
                12 if owner == SERVICE => {
                    let mut start = at;
                    let service = name(data,&mut start)?;
                    if service.ends_with(SERVICE) && !self.services.contains(&service) { self.services.push(service); }
                },
                33 if owner.ends_with(SERVICE) => { self.ports.insert(owner,word(r,4)?); },
                16 if owner.ends_with(SERVICE) => {
                    let mut txt = HashMap::new();
                    let mut i = 0;
                    while i < r.len() {
                        let n = r[i] as usize;
                        i += 1;
                        if let Some((k,v)) = std::str::from_utf8(r.get(i..i+n)?).ok()?.split_once('=') {
                            txt.insert(k.to_owned(),v.to_owned());
                        }
                        i += n;
                    }
                    self.txt.insert(owner,txt);
                },
                _ => {}
            }
            at += length;
        }
        Some(())
    }
    fn rooms(&self, ip: Ipv4Addr) -> Vec<Room> {
        self.services.iter().filter_map(|service| {
            let attrs = self.txt.get(service)?;
            let port = self.ports.get(service)?;
            let id = attrs.get("room")?;
            if *port == 0 || attrs.get("version")? != "9" || id.is_empty() || id.encode_utf16().count() > 64 {return None;}
            let name = attrs.get("name").unwrap_or(service).chars().take(24).collect();
            Some(Room{id:id.clone(),name,address:format!("{ip}:{port}")})
        }).collect()
    }
}
#[tauri::command]
pub async fn discover_lan() -> Result<Vec<Room>, String> {
    let socket = UdpSocket::bind("0.0.0.0:0").await.map_err(|e|e.to_string())?;
    socket.set_multicast_ttl_v4(255).map_err(|e|e.to_string())?;
    let query = b"\0\0\0\0\0\x01\0\0\0\0\0\0\x0b_neriplayer\x04_tcp\x05local\0\0\x0c\0\x01";
    let mut buf = [0u8; 9000];
    let mut records: HashMap<Ipv4Addr,Records> = HashMap::new();
    for _ in 0..2 {
        socket.send_to(query, "224.0.0.251:5353").await.map_err(|e|e.to_string())?;
        let until = Instant::now() + Duration::from_millis(1000);
        for _ in 0..128 {
            let Ok(response) = timeout_at(until,socket.recv_from(&mut buf)).await else {break;};
            let (n,addr) = response.map_err(|e|e.to_string())?;
            if let std::net::IpAddr::V4(ip) = addr.ip() {
                if ip.is_private() && addr.port() == 5353 { records.entry(ip).or_default().read(&buf[..n]); }
            }
        }
    }
    let mut rooms: Vec<_> = records.into_iter().flat_map(|(ip,records)| records.rooms(ip)).collect();
    rooms.sort_by(|a,b|a.id.cmp(&b.id));
    rooms.dedup_by(|a,b|a.id==b.id);
    Ok(rooms)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ptr_srv_txt_and_loop() {
        assert!(name(&[192,0],&mut 0).is_none());
        let mut packet = b"\0\0\x84\0\0\0\0\x03\0\0\0\0\x0b_neriplayer\x04_tcp\x05local\0".to_vec();
        packet.extend_from_slice(b"\0\x0c\0\x01\0\0\0\x78\0\x04\x01X\xc0\x0c");
        packet.extend_from_slice(b"\x01X\xc0\x0c\0\x21\0\x01\0\0\0\x78\0\x08\0\0\0\0\x1f\x90\xc0\x0c");
        packet.extend_from_slice(b"\x01X\xc0\x0c\0\x10\0\x01\0\0\0\x78\0\x11\x09version=9\x06room=A");
        let mut records = Records::default();
        records.read(&packet).unwrap();
        let rooms = records.rooms(Ipv4Addr::new(192,168,1,2));
        assert_eq!(rooms[0].address,"192.168.1.2:8080");
    }
}
