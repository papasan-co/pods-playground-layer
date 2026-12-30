import { fieldText } from './fieldText'
import { isRecord, isUiOnlyGroupName, type FormField } from './formMapper'

type Item = Record<string, unknown>

function formattedValue(item: Item): string {
  const value = item.value ?? item.end ?? item.start
  if (typeof value !== 'number' && typeof value !== 'string') return ''
  if (value === '') return ''

  const prefix = typeof item.prefix === 'string' ? item.prefix : ''
  const suffix = typeof item.suffix === 'string' ? item.suffix : ''
  return `${prefix}${value}${suffix}`
}

function groupValues(field: FormField, item: Item): Item {
  if (!field.name || isUiOnlyGroupName(field.name)) return item

  const group = item[field.name]
  return isRecord(group) ? group : {}
}

function wordsInField(field: FormField, item: Item): string {
  if (field.type === 'row') return firstWrittenText(field.fields, item)
  if (field.type === 'group') return firstWrittenText(field.children, groupValues(field, item))

  return field.name ? fieldText(field, item[field.name]) : ''
}

function firstWrittenText(fields: FormField[] = [], item: Item): string {
  for (const field of fields) {
    const words = wordsInField(field, item)
    if (words) return words
  }

  return ''
}

export function summarizeRepeaterItem(field: FormField, item: Item, index: number): string {
  const label = typeof item.label === 'string' ? item.label : ''
  const value = formattedValue(item)

  if (label && value) return `${label} — ${value}`
  return label || value || firstWrittenText(field.fields, item) || `Item #${index + 1}`
}
