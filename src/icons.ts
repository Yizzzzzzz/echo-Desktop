import { h, defineComponent } from 'vue'

const paths: Record<string, string> = {
  home: 'M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z',
  library: 'M4 4v16M9 4v16M14 5l5 15',
  list: 'M3 5h13M3 11h8M3 17h5M17 17V9l4-1M17 17a3 2.5 0 1 1-6 0 3 2.5 0 1 1 6 0',
  next: 'M5 5v14l11-7ZM19 5v14', prev: 'M19 5v14L8 12ZM5 5v14',
  play: 'M7 4v16l13-8Z', pause: 'M6 5h3v14H6zM15 5h3v14h-3z',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
  users: 'M13 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M2 20a6 6 0 0 1 6-6h3a6 6 0 0 1 6 6M17 5a3 3 0 0 1 0 6M18 14q4 1 4 6',
  chart: 'M4 19v-6m5 6V4m6 15V9m5 10v-7',
  settings: 'M10 2h4l.6 2.5 2.5 1.4 2.5-.6 2 3.4-1.9 1.9v2.8l1.9 1.9-2 3.4-2.5-.6-2.5 1.4L14 22h-4l-.6-2.5-2.5-1.4-2.5.6-2-3.4 1.9-1.9v-2.8L2.4 8.7l2-3.4 2.5.6 2.5-1.4ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  collapse: 'M4 4v16m14-15-7 7 7 7', expand: 'M4 4v16m7-15 7 7-7 7',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  heart: 'M12 21 4 13C-2 6 7 0 12 7c5-7 14-1 8 6Z',
  plus: 'M5 12h14M12 5v14', close: 'M6 6l12 12M6 18 18 6', down: 'M6 9l6 6 6-6',
  arrow: 'M9 5l7 7-7 7', download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  volume: 'M3 9h4l5-4v14l-5-4H3ZM16 9a5 5 0 0 1 0 6M19 5a10 10 0 0 1 0 14',
  mute: 'M3 9h4l5-4v14l-5-4H3ZM16 9l6 6m-6 0 6-6',
  顺序: 'M3 6h17M3 12h17M3 18h17m-3-3 3 3-3 3',
  随机: 'M3 6h2c7 0 7 12 14 12h2m-3-3 3 3-3 3M3 18h2q3 0 5-3M14 9q2-3 5-3h2m-3-3 3 3-3 3',
  单曲: 'M3 12V9q0-4 4-4h12l-3-3m3 3-3 3M21 12v3q0 4-4 4H5l3 3m-3-3 3-3M10.5 11l2-1v5',
  time: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l4 2',
  note: 'M10 17V6l10-2v11M10 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0M20 15a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0',
  fire: 'M13 2c0 7-7 7-6 11l-3-3c-4 15 19 15 16 2l-2 2c1-6-2-10-5-12Z',
  disc: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M5 12q0-6 6-7',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  calendar: 'M4 5h16v16H4ZM8 3v4m8-4v4M4 10h16',
  headphones: 'M3 15v-3a9 9 0 0 1 18 0v3M3 13h4v7H5q-2 0-2-2ZM21 13h-4v7h2q2 0 2-2Z',
  bili: 'M3 7h18v13H3zM7 3l3 4m7-4-3 4M8 12v3m8-3v3',
  video: 'M2 7q0-3 4-3h12q4 0 4 3v10q0 3-4 3H6q-4 0-4-3ZM10 9l5 3-5 3Z',
  radio: 'M3 10v4m4-9v14m5-16v18m5-14v10m4-7v4',
  refresh: 'M4 10a8 8 0 0 1 15-2l1 2m-6 0h6V4M20 14a8 8 0 0 1-15 2l-1-2m6 0H4v6',
}

export const Icon = defineComponent({
  props: { name: { type: String, required: true }, solid: Boolean },
  setup(props) {
    return () => h('svg', {
      class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true', fill: props.solid ? 'currentColor' : 'none',
      stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    }, [h('path', { d: paths[props.name] })])
  },
})
