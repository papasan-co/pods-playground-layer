import type { FormField } from './formMapper'

export function isPlainTextField(field: FormField): boolean {
  return ['input', 'text', 'textarea'].includes(field.type)
}

export function isRichTextField(field: FormField): boolean {
  return field.type === 'rich-text' || field.type === 'wysiwyg'
}

/** Text a person can type or fill from the page's source. */
export function isTextField(field: FormField): boolean {
  return isPlainTextField(field) || isRichTextField(field)
}

function richTextWords(html: string): string {
  return html
    .replace(/<\/?(?:br|p|h[1-6]|li|div)\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

export function fieldText(field: FormField, value: unknown): string {
  if (!isTextField(field) || typeof value !== 'string') return ''

  const words = isRichTextField(field) ? richTextWords(value) : value
  return words.replace(/\s+/g, ' ').trim()
}
