import { Extension, Mark, commands, mergeAttributes } from '@tiptap/core'

// Keep the existing shared UEditor and its safe link parser. These marks only
// add the inline semantics carried by imported, editable website copy.
const Superscript = Mark.create({
  name: 'superscript',
  excludes: 'subscript',
  parseHTML: () => [{ tag: 'sup' }],
  renderHTML: ({ HTMLAttributes }) => ['sup', mergeAttributes(HTMLAttributes), 0],
})

const Subscript = Mark.create({
  name: 'subscript',
  excludes: 'superscript',
  parseHTML: () => [{ tag: 'sub' }],
  renderHTML: ({ HTMLAttributes }) => ['sub', mergeAttributes(HTMLAttributes), 0],
})

const Citation = Mark.create({
  name: 'citation',
  parseHTML: () => [{ tag: 'cite' }],
  renderHTML: ({ HTMLAttributes }) => ['cite', mergeAttributes(HTMLAttributes), 0],
})

// Words with a style of their own: the importer names them, the design styles
// them by that name. They keep the name and nothing else, and text typed after
// them is ordinary text. They may nest, so the mark does not exclude itself.
const namedStyle = {
  excludes: '',
  inclusive: false,
  keepOnSplit: false,
  addAttributes: () => ({
    name: {
      parseHTML: (element: HTMLElement) => element.getAttribute('data-au-rich-text-run'),
      renderHTML: ({ name }: { name: string }) => ({ 'data-au-rich-text-run': name }),
    },
  }),
  renderHTML: ({ HTMLAttributes }: { HTMLAttributes: Record<string, string> }) => ['span', HTMLAttributes, 0] as const,
}
const namedStyleTag = 'span[data-au-rich-text-run]:not([data-au-rich-text-run=""])'

// Marks save in one fixed order, and the inner of two is cut where the outer
// ends. Styled words sit outside bold and italic, and inside a link (priority
// 1000) unless they hold one, so neither they nor the link are cut in pieces.
const NamedStyle = Mark.create({
  ...namedStyle,
  name: 'namedStyle',
  priority: 900,
  parseHTML: () => [{ tag: namedStyleTag }],
})

const NamedStyleAroundLink = Mark.create({
  ...namedStyle,
  name: 'namedStyleAroundLink',
  priority: 1100,
  parseHTML: () => [{ tag: namedStyleTag, getAttrs: element => element.querySelector('a[href]') ? null : false }],
})

const AuthoredAttributes = Extension.create({
  name: 'authoredRichTextAttributes',
  priority: 90,
  addCommands() {
    return {
      // Core honors keepOnSplit at the end of a paragraph, but a middle
      // split inherits its attributes. Only the newly split node loses the
      // copied ID; existing authored duplicates remain untouched.
      splitBlock: options => (props) => {
        const originalId = props.tr.selection.$from.parent.attrs.id
        const split = commands.splitBlock(options)(props)
        const next = props.tr.selection.$from
        if (split && props.dispatch && originalId && next.parent.attrs.id === originalId) {
          props.tr.setNodeMarkup(next.before(), undefined, { ...next.parent.attrs, id: null })
        }
        return split
      },
    }
  },
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading', 'bulletList', 'orderedList', 'listItem'],
        attributes: {
          id: {
            default: null,
            keepOnSplit: false,
            parseHTML: element => {
              const id = element.getAttribute('id')
              return id && !/\s/u.test(id) ? id : null
            },
          },
        },
      },
      {
        types: ['link'],
        attributes: {
          title: { default: null },
        },
      },
    ]
  },
})

export const podRichTextExtensions = [
  NamedStyleAroundLink,
  NamedStyle,
  Superscript,
  Subscript,
  Citation,
  AuthoredAttributes,
]

export const podRichTextStarterKit = {
  heading: { levels: [2] as [2] },
  blockquote: false,
  codeBlock: false,
  horizontalRule: false,
  link: {
    openOnClick: false,
    autolink: false,
    linkOnPaste: false,
    HTMLAttributes: { target: null, rel: null },
  },
} as const

/**
 * An inline rich-text field (`inline: true`, a heading's words) edits as one
 * paragraph of marks: no headings or lists, and its value holds no `<p>`, so
 * it can render inside the heading it belongs to.
 */
export const podInlineRichTextStarterKit = {
  ...podRichTextStarterKit,
  heading: false,
  bulletList: false,
  orderedList: false,
  listItem: false,
} as const

/** Give the editor an inline field's value as the one paragraph it edits. */
export function toInlineEditorHtml(value: string): string {
  return `<p>${value}</p>`
}

/** Keep an inline field's words and marks without paragraphs; a new line becomes a line break. */
export function fromInlineEditorHtml(html: string): string {
  return html
    .trim()
    .replace(/^<p[^>]*>/, '')
    .replace(/<\/p>$/, '')
    .replace(/<\/p>\s*<p[^>]*>/g, '<br>')
}

/**
 * Whether body copy came as bare words, with no paragraph, heading or list of
 * its own. The design's element is then the paragraph, or a row the words are
 * laid out in, and a `<p>` inside it would change how the line looks.
 */
export function isBareBodyHtml(value: string): boolean {
  return value !== '' && !/<(?:p|h[1-6]|ul|ol|li|div|blockquote|pre|hr|table)\b/i.test(value)
}

/** Take bare body copy out of the one paragraph it was edited in; anything longer stays as it is. */
export function fromBareBodyEditorHtml(html: string): string {
  return html.replace(/^<p>((?:(?!<\/p>)[\s\S])*)<\/p>$/, '$1')
}
