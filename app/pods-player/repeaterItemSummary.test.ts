import { describe, expect, it } from 'vitest'

import { summarizeRepeaterItem } from './repeaterItemSummary'

const title = { type: 'input', name: 'title' }
const text = { type: 'textarea', name: 'text' }
const steps = { type: 'repeater', fields: [title, text] }

describe('repeater item summary', () => {
  it('keeps a label ahead of other words', () => {
    const item = { label: 'Step one', title: 'Start here' }
    expect(summarizeRepeaterItem(steps, item, 0)).toBe('Step one')
  })

  it('keeps the label and formatted value together', () => {
    const item = { label: 'Price', prefix: '$', value: 12, suffix: ' per month' }
    expect(summarizeRepeaterItem(steps, item, 0)).toBe('Price — $12 per month')
  })

  it('keeps zero and range values ahead of written text', () => {
    const item = { title: 'Progress', start: 10, end: 80, suffix: '%' }
    expect(summarizeRepeaterItem(steps, { ...item, value: 0 }, 0)).toBe('0%')
    expect(summarizeRepeaterItem(steps, item, 0)).toBe('80%')
    expect(summarizeRepeaterItem(steps, { start: 10 }, 0)).toBe('10')
  })

  it('uses declaration order even when the saved keys are reversed', () => {
    const item = { text: 'Bring a pencil', title: '  Draw   a\nmap  ' }
    expect(summarizeRepeaterItem(steps, item, 0)).toBe('Draw a map')
    expect(summarizeRepeaterItem({ ...steps, fields: [text, title] }, item, 0)).toBe(
      'Bring a pencil',
    )
  })

  it('skips blank fields and references to other records', () => {
    const item = { title: '  ', text: 'Bring a pencil' }
    expect(summarizeRepeaterItem(steps, item, 0)).toBe('Bring a pencil')
    expect(summarizeRepeaterItem(steps, { ...item, title: { $from: 'entry.title' } }, 0)).toBe(
      'Bring a pencil',
    )
  })

  it.each(['rich-text', 'wysiwyg'])('reads the words of %s without markup', (type) => {
    const list = { ...steps, fields: [{ type, name: 'intro' }, title] }
    const intro = '<p>Visit <a href="/us">our <em>studio</em></a>.</p><p>Open<br>  daily</p>'
    const blank = { intro: '<p>&nbsp;<br></p>', title: 'Welcome' }
    expect(summarizeRepeaterItem(list, { intro }, 0)).toBe('Visit our studio. Open daily')
    expect(summarizeRepeaterItem(list, blank, 0)).toBe('Welcome')
  })

  it('skips settings and pictures before a title, even when stored as strings', () => {
    const fields = [
      { type: 'icon-source', name: 'symbol' },
      { type: 'link', name: 'destination' },
      { type: 'medias', name: 'cover' },
      { type: 'color-select', name: 'accent' },
      { type: 'select', name: 'layout' },
      { type: 'reference', name: 'page' },
      title,
    ]
    const item = {
      _design_item_key: 'design-item-123',
      symbol: 'lucide:map',
      destination: 'https://example.com',
      cover: 'map.jpg',
      accent: 'blue',
      layout: 'wide',
      page: 'page-123',
      title: 'Plan your route',
    }
    expect(summarizeRepeaterItem({ ...steps, fields }, item, 0)).toBe('Plan your route')
  })

  it('falls back to the row number for an empty or picture-only row', () => {
    const pictures = { type: 'repeater', fields: [{ type: 'medias', name: 'photo' }] }
    expect(summarizeRepeaterItem(steps, {}, 2)).toBe('Item #3')
    expect(summarizeRepeaterItem(pictures, { photo: 'map.jpg' }, 0)).toBe('Item #1')
  })

  it('reads layout rows and display groups from the same item', () => {
    const row = { type: 'row', fields: [{ type: 'text', name: 'caption' }] }
    const fields = [{ type: 'group', name: '__copy', children: [row] }, title]
    const item = { caption: 'First stop', title: 'Later' }
    expect(summarizeRepeaterItem({ ...steps, fields }, item, 0)).toBe('First stop')
  })

  it('reads a named group from its own values and skips it when missing', () => {
    const fields = [{ type: 'group', name: 'details', children: [text] }, title]
    const item = { text: 'Outside', title: 'Later' }
    const grouped = { ...item, details: { text: 'Inside' } }
    expect(summarizeRepeaterItem({ ...steps, fields }, grouped, 0)).toBe('Inside')
    expect(summarizeRepeaterItem({ ...steps, fields }, item, 0)).toBe('Later')
  })
})
