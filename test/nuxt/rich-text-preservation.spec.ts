import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { describe, expect, it } from 'vitest'
import { fromBareBodyEditorHtml, fromInlineEditorHtml, isBareBodyHtml, podInlineRichTextStarterKit, podRichTextExtensions, podRichTextStarterKit, toInlineEditorHtml } from '../../app/pods-player/runtime/richTextPreservation'

const passage = '<p>A complete <em>editable</em> passage preserves <strong>emphasis</strong>, a <a href="#citation" title="Source note">source link</a>, H<sub>2</sub>O and a citation<sup>1</sup>.</p><p id="citation"><cite>Field notes, synthetic edition.</cite> Every word belongs in the editable document.</p>'

function editorFor(content: string, onUpdate = () => {}) {
  return new Editor({
    element: document.createElement('div'),
    content,
    extensions: [StarterKit.configure(podRichTextStarterKit), ...podRichTextExtensions],
    onUpdate,
  })
}

describe('shared rich text preservation', () => {
  it('mounts, edits and reopens the complete passage without losing its semantics', () => {
    let updates = 0
    const editor = editorFor(passage, () => updates++)
    expect(updates).toBe(0)
    editor.commands.insertContentAt(editor.state.doc.content.size, '<p>Saved native edit.</p>')
    const saved = editor.getHTML()
    editor.destroy()
    const reopened = editorFor(saved)
    const dom = reopened.view.dom
    expect(dom.textContent).toContain('Saved native edit.')
    for (const tag of ['em', 'strong', 'a', 'cite', 'sup', 'sub']) expect(dom.querySelectorAll(tag)).toHaveLength(1)
    expect(dom.querySelector('a')?.getAttribute('href')).toBe('#citation')
    expect(dom.querySelector('a')?.getAttribute('title')).toBe('Source note')
    expect(dom.querySelector('a')?.getAttribute('target')).toBeNull()
    expect(dom.querySelector('a')?.getAttribute('rel')).toBeNull()
    expect(dom.querySelectorAll('p')).toHaveLength(3)
    expect(dom.querySelector('p#citation cite')?.textContent).toBe('Field notes, synthetic edition.')
    reopened.destroy()
  })

  it('retains authored allowed link attributes while refusing unsafe URLs and event attributes', () => {
    const editor = editorFor('<p id="safe" onclick="alert(1)"><a href="https://example.test/source" target="_blank" rel="noopener noreferrer" title="Reference">Safe</a> <a href="javascript:alert(1)" onclick="alert(2)">Unsafe</a></p>')
    const html = editor.getHTML()
    expect(html).toContain('id="safe"')
    expect(html).toContain('href="https://example.test/source"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('onclick')
    editor.destroy()
  })

  it('does not invent renamed identities for ambiguous duplicate authored IDs', () => {
    const editor = editorFor(passage + passage)
    expect(editor.view.dom.querySelectorAll('[id="citation"]')).toHaveLength(2)
    // This input fails the whole-page uniqueness gate; preservation must not
    // silently rewrite the author's IDs into a different reference scheme.
    expect(editor.getHTML()).not.toContain('citation-2')
    editor.destroy()
  })

  it('keeps an existing paragraph ID once when an ordinary Enter splits its text', () => {
    const editor = editorFor('<p id="citation">Original citation text</p>')
    editor.commands.setTextSelection(10)
    editor.commands.splitBlock()
    expect(editor.view.dom.querySelectorAll('p')).toHaveLength(2)
    expect(editor.view.dom.querySelectorAll('[id="citation"]')).toHaveLength(1)
    expect(editor.view.dom.textContent).toBe('Original citation text')
    editor.destroy()
  })
})

// Jon, 2 November: a heading with bold, superscript or subscript edits in the rich text editor.
describe('inline rich text for headings', () => {
  it('edits a heading as marks only and saves it without paragraphs', () => {
    const heading = 'Why H<sub>2</sub>O <strong>matters</strong>'
    const editor = new Editor({
      element: document.createElement('div'),
      content: toInlineEditorHtml(heading),
      extensions: [StarterKit.configure(podInlineRichTextStarterKit), ...podRichTextExtensions],
    })
    expect(fromInlineEditorHtml(editor.getHTML())).toBe(heading)
    // Pasted block structure is flattened to marks: the inline kit has no headings or lists.
    editor.commands.setContent(toInlineEditorHtml('<h2>A</h2><ul><li>B</li></ul>'))
    expect(editor.view.dom.querySelectorAll('ul, ol, li, h2')).toHaveLength(0)
    expect(editor.view.dom.textContent).toContain('A')
    expect(editor.view.dom.textContent).toContain('B')
    editor.destroy()
    expect(fromInlineEditorHtml('<p>First line</p><p>second <em>line</em></p>')).toBe('First line<br>second <em>line</em>')
  })
})

// The importer names words that have a style of their own; the design styles them by that name.
describe('named styled words', () => {
  const run = (name: string, words: string) => `<span data-au-rich-text-run="${name}">${words}</span>`

  function inlineEditorFor(value: string) {
    return new Editor({
      element: document.createElement('div'),
      content: toInlineEditorHtml(value),
      extensions: [StarterKit.configure(podInlineRichTextStarterKit), ...podRichTextExtensions],
    })
  }

  /** Type at the caret as the browser does: the new text takes the marks found there. */
  function type(editor: Editor, at: number, text: string) {
    editor.commands.setTextSelection(at)
    editor.view.dispatch(editor.state.tr.insertText(text))
  }

  function savedInline(value: string, edit: (editor: Editor) => void = () => {}) {
    const editor = inlineEditorFor(value)
    edit(editor)
    const saved = fromInlineEditorHtml(editor.getHTML())
    editor.destroy()
    return saved
  }

  it.each([
    ['one style', `The ${run('mark', 'answer')}`],
    ['neighbours with different names', `${run('part', '→')}${run('mark2', 'Label')}`],
    ['one style inside another', run('mark', `the ${run('mark2', 'short')} answer`)],
    ['bold and italic inside', run('mark', 'the <strong>right</strong> <em>answer</em>')],
    ['a link around', `<a href="/visit">Plan ${run('mark', 'your')} visit</a>`],
    ['a link inside', run('mark', 'Plan <a href="/visit">your</a> visit')],
  ])('saves an inline text with %s as it was loaded', (_, value) => {
    expect(savedInline(value)).toBe(value)
  })

  it('saves the styled words of a full text as they were loaded', () => {
    const value = `<h2>The ${run('mark', 'answer')}</h2><p>${run('part', 'One')} more</p><ul><li><p>${run('mark2', 'Row')}</p></li></ul>`
    const editor = editorFor(value)
    expect(editor.getHTML()).toBe(value)
    editor.destroy()
  })

  it('keeps bold and italic around styled words', () => {
    expect(savedInline(`The <strong>${run('mark', 'answer')}</strong>`)).toBe(`The ${run('mark', '<strong>answer</strong>')}`)
    expect(savedInline(`<em>The ${run('mark', 'answer')}</em>`)).toBe(`<em>The </em>${run('mark', '<em>answer</em>')}`)
  })

  it('keeps the style of a letter typed inside, and leaves out what is typed after', () => {
    const value = `The ${run('mark', 'anser')}`
    expect(savedInline(value, editor => type(editor, 8, 'w'))).toBe(`The ${run('mark', 'answer')}`)
    expect(savedInline(value, editor => type(editor, 10, ' now'))).toBe(`The ${run('mark', 'anser')} now`)
  })

  it('starts a new paragraph after styled words without their style', () => {
    const editor = editorFor(`<p>${run('mark', 'answer')}</p>`)
    editor.commands.setTextSelection(7)
    editor.commands.splitBlock()
    editor.view.dispatch(editor.state.tr.insertText('Next'))
    expect(editor.getHTML()).toBe(`<p>${run('mark', 'answer')}</p><p>Next</p>`)
    editor.destroy()
  })

  it('drops a span without a name, and everything but the name', () => {
    expect(savedInline('The <span style="color:red">an</span><span data-au-rich-text-run="">swer</span>')).toBe('The answer')
    expect(savedInline('The <span data-au-rich-text-run="mark" style="color:red" onclick="alert(1)">answer</span>')).toBe(`The ${run('mark', 'answer')}`)
  })
})

// The design's own element is the paragraph, or a row the words are laid out in.
describe('body copy without a paragraph', () => {
  it.each([
    ['styled words', '<span data-au-rich-text-run="mark">→</span> A clear next step'],
    ['a line break', 'First line<br>second <em>line</em>'],
    ['a link', 'Read <a href="/visit">the guide</a>, H<sub>2</sub>O'],
  ])('saves a line with %s as it was loaded', (_, value) => {
    expect(isBareBodyHtml(value)).toBe(true)
    const editor = editorFor(toInlineEditorHtml(value))
    expect(fromBareBodyEditorHtml(editor.getHTML())).toBe(value)
    editor.destroy()
  })

  it('tells bare words from copy with paragraphs, headings or lists, and from nothing', () => {
    for (const value of ['', '<p>One</p>', '<h2>One</h2>', '<ul><li>One</li></ul>', 'One <p>two</p>']) {
      expect(isBareBodyHtml(value)).toBe(false)
    }
  })

  it('leaves more than one paragraph, a heading and a list as they are', () => {
    for (const html of ['<p>One</p><p>Two</p>', '<h2>One</h2>', '<p>One</p><ul><li><p>Two</p></li></ul>', '<p>One</p><h2>Two</h2><p>Three</p>']) {
      expect(fromBareBodyEditorHtml(html)).toBe(html)
    }
  })
})
