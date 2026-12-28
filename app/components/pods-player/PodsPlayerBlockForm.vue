<script setup lang="ts">
import Sortable from 'sortablejs'
import { calBookingPath } from '@papasan-co/autumn-web-primitives'
import { get as dotGet } from 'lodash-es'
import type { ShallowRef } from 'vue'
import type { FormField } from '#pods-player/formMapper'
import type { PodsPlayerViewport } from '#pods-player/types'
import PodsPlayerResponsiveField from './PodsPlayerResponsiveField.vue'
import PodsPlayerBrandColorPicker from './PodsPlayerBrandColorPicker.vue'
import PodsPlayerOptionCards from './PodsPlayerOptionCards.vue'
import PodsPlayerLinkPicker from './PodsPlayerLinkPicker.vue'
import PodsPlayerMediaPicker from './PodsPlayerMediaPicker.vue'
import PodsPlayerGeoPointPicker from './PodsPlayerGeoPointPicker.vue'
import PodsPlayerIconSourceField from './PodsPlayerIconSourceField.vue'
import PodsPlayerPositionPicker from './PodsPlayerPositionPicker.vue'
import PodsPlayerRichTextEditor from './PodsPlayerRichTextEditor.vue'
import PodsPlayerBoundField from './PodsPlayerBoundField.vue'
import { fieldReference, referenceTo, type FieldReference, type FieldSource } from '#pods-player/fieldSource'
import { identifyRepeaterBlueprint } from '#pods-player/designItemIdentity'
import {
  activeVariantFields,
  datetimeFromInput,
  datetimeInputValue,
  type NestedPodValue,
} from "#pods-player/fieldPrimitives";

/**
 * pods-playground-layer.app.components.pods-player.PodsPlayerBlockForm
 *
 * YAML-driven form renderer for pods. This powers the “Form” tab in the right
 * panel. It is promoted from the `cms-story-components` playground so the CMS
 * and the playground share the same authoring controls.
 */

defineOptions({ name: "PodsPlayerBlockForm" });

const props = defineProps<{
  fields: FormField[]
  modelValue: Record<string, unknown>
  rootModelValue?: Record<string, unknown>
  viewport?: PodsPlayerViewport
  compositeFieldUpdates?: boolean
  /** Payload address owned by this recursive form; display groups add no segment. */
  fieldPrefix?: string
  mediaItems?: Array<Record<string, unknown>>
  storyMediaItems?: Array<Record<string, unknown>>
  libraryMediaItems?: Array<Record<string, unknown>>
  mediaSourceMode?: 'cms' | 'playground'
  /**
   * What a `link` field may point at on this site — pages, addressable
   * collection entries, forms. The form has no notion of a site, so the host
   * supplies these the same way it supplies the media catalogue.
   */
  linkTargets?: Array<Record<string, unknown>>
  readOnly?: boolean
  /**
   * Field-anchored notes (e.g. accessibility auto-adjustments) rendered under
   * the matching control, keyed by the YAML field dot-path.
   */
  fieldNotes?: Array<{ fieldPath: string; message: string }>
  /**
   * A host's request to bring one field into view: open whichever collapsed
   * group cards and repeater rows stand between the form's surface and the
   * addressed field. The address is the payload path (`title`, `cta.label`,
   * `stats.0.value`); the nonce distinguishes repeated requests for the same
   * field. State-driven on purpose — a host clicking the form's own toggle
   * buttons races the disclosure animation and the trigger wiring, which is
   * exactly how this prop earned its existence.
   */
  revealField?: { key: string; nonce: number } | null
  /**
   * What the host actually renders for each colour field when it is unset,
   * keyed by field name, as a CSS colour or `transparent`. The colour picker
   * shows this for its "default" choice, and a text colour's contrast check
   * uses the rendered background when no background was chosen.
   */
  autoColors?: Record<string, string>
  /**
   * Where fields on this page may be filled from (a collection's Entry page
   * fills them from the entry it draws). A field holding a reference is shown
   * filled, whether or not this is given; with it, a text field can be
   * filled from one of its values, and a filled one names what fills it.
   */
  fieldSource?: FieldSource | null
}>()

/**
 * Resolve the note for a field by exact or prefix dot-path match.
 *
 * Role: Surfaces "adjusted to meet accessibility standards"-style notes next
 * to the responsible control so auto-corrections are visible, never silent.
 */
function noteFor(field: FormField): string | null {
  const notes = props.fieldNotes;

  if (!notes?.length) {
    return null;
  }

  const key = String(
    (field as { path?: unknown }).path || field.name || "",
  ).trim();

  if (!key) {
    return null;
  }

  const match = notes.find(
    (note) => note.fieldPath === key || note.fieldPath.startsWith(`${key}.`),
  );

  return match?.message || null;
}

interface UpdatePayload {
  field: string;
  value: unknown;
  structural?: boolean;
}

const emit = defineEmits<{
  (e: "update:modelValue", value: UpdatePayload): void;
  (e: "update:viewport", value: PodsPlayerViewport): void;
}>();

/** Field types whose value is text a person types, so length is meaningful. */
const LENGTH_LIMITED_TYPES = new Set(['input', 'text', 'textarea'])

/**
 * The length limits the pack build compiled onto a field, if any.
 *
 * Two numbers doing different jobs. The ADVISORY is what this pod's design
 * wants — a hero headline and a card title in a three-up grid want very
 * different room — so passing it is a warning and never a wall. The CEILING
 * comes from the field's role and catches the absurd: a five-hundred-character
 * headline. A field the pack build left alone, or a pack built before limits
 * existed, carries none, which reads as unlimited.
 */
function limitsOf(field: FormField): { advisory: number | null; ceiling: number | null } | null {
  if (!LENGTH_LIMITED_TYPES.has(String(field.type ?? ''))) return null

  const raw = (field as { limits?: unknown }).limits
  if (!raw || typeof raw !== 'object') return null

  const advisory = typeof (raw as Record<string, unknown>).advisory === 'number'
    ? (raw as Record<string, number>).advisory
    : null
  const ceiling = typeof (raw as Record<string, unknown>).ceiling === 'number'
    ? (raw as Record<string, number>).ceiling
    : null

  return advisory === null && ceiling === null ? null : { advisory, ceiling }
}

/**
 * Count characters the way the API counts them.
 *
 * PHP's `mb_strlen` counts code points; JavaScript's `.length` counts UTF-16
 * units, so an emoji is one character to the server and two to the form.
 * Spreading iterates by code point, which keeps the counter, the cap and the
 * API's refusal all agreeing about the same string.
 */
function charCount(value: unknown): number {
  return typeof value === 'string' ? [...value].length : 0
}

/**
 * Find an inline-rendered field by name.
 *
 * Groups and repeaters recurse into their own form instance, so each instance
 * only has to look at its own fields and one level into a `row`, which renders
 * its children inline rather than recursing.
 */
function fieldByName(name: string): FormField | null {
  for (const field of props.fields) {
    if (field.name === name) return field
    if (field.type === 'row') {
      const child = (field.fields || []).find((candidate) => candidate.name === name)
      if (child) return child
    }
  }
  return null
}

/** Transient "that did not fit" messages, keyed by field name. */
const limitNotices = ref<Record<string, string>>({})

/**
 * What to say under a limited control.
 *
 * Two different messages. The transient one reports growth that was just
 * refused, so a paste never loses its tail in silence — that is the everyday
 * case.
 *
 * The standing one covers a value ALREADY over its ceiling. That state cannot
 * be reached through any write path — all three refuse it — so it arises only
 * when a later pack build LOWERS a ceiling under content that was legal when
 * it was written. Rare, and worth saying out loud when it happens: the API
 * will refuse a shortened-but-still-over edit, and someone who shortened it a
 * little and hit save deserves to have been told rather than to meet a
 * refusal with no warning.
 */
function noticeFor(field: FormField): string | null {
  const ceiling = limitsOf(field)?.ceiling ?? null
  const length = charCount(props.modelValue[String(field.name ?? '')])

  if (ceiling !== null && length > ceiling) {
    return `${length - ceiling} characters over the ${ceiling}-character limit. This will not save until it is shorter.`
  }

  return limitNotices.value[String(field.name ?? '')] || null
}

/**
 * Hold the ceiling on an incoming value, and say what did not fit.
 *
 * Never trims a value already stored: a block written before a ceiling existed
 * can still be shortened, because refusing every edit to it would leave the
 * only over-limit content on the site permanently uneditable. Only GROWTH past
 * the ceiling is refused, and the excess is reported rather than disappearing
 * — a paste that silently loses its tail is the failure this guards against.
 */
function withinCeiling(field: FormField, next: unknown): string | null {
  const ceiling = limitsOf(field)?.ceiling ?? null
  const name = String(field.name ?? '')
  if (ceiling === null || typeof next !== 'string') return null

  const incoming = [...next]
  const stored = [...(typeof props.modelValue[name] === 'string' ? props.modelValue[name] as string : '')]

  if (incoming.length <= ceiling || incoming.length <= stored.length) {
    if (limitNotices.value[name]) delete limitNotices.value[name]
    return null
  }

  const kept = stored.length > ceiling ? stored : incoming.slice(0, ceiling)
  const dropped = incoming.length - kept.length

  limitNotices.value[name] = dropped === 1
    ? `1 character over the ${ceiling}-character limit and was not added.`
    : `${dropped} characters over the ${ceiling}-character limit and were not added.`

  return kept.join('')
}

function updateField(name: string, value: unknown, type: string, structural = false) {
  if (props.readOnly) return

  const field = fieldByName(name)
  const held = field ? withinCeiling(field, value) : null

  const v = type === 'number' ? Number(value) : (held ?? value)
  emit('update:modelValue', { field: name, value: v, structural })

}

/** Text a person types: the fields that can be filled from the page's source instead. */
const FILLABLE_TYPES = new Set(['input', 'text', 'textarea', 'rich-text', 'wysiwyg'])

/** The reference a field holds in place of a value, or null for an ordinary value. */
function referenceIn(field: FormField): FieldReference | null {
  return field.name ? fieldReference(props.modelValue[field.name]) : null
}

/** Whether a text field may be filled from the page's source, and isn't already. */
function canFillFromSource(field: FormField): boolean {
  return Boolean(props.fieldSource?.fields.length)
    && FILLABLE_TYPES.has(String(field.type ?? ''))
    && !referenceIn(field)
    && !isReadOnly(field)
}

/** The choices for filling a field from the page's source, in the order the host gives them. */
function fillFromItems(field: FormField) {
  return [(props.fieldSource?.fields ?? []).map(source => ({
    label: source.label,
    onSelect: () => fillFrom(field, source.name),
  }))]
}

/** Fill a field from one of the source's values, replacing whatever it holds. */
function fillFrom(field: FormField, name: string) {
  if (!field.name || !props.fieldSource || isReadOnly(field)) return
  emit('update:modelValue', { field: field.name, value: referenceTo(props.fieldSource, name) })
}

/**
 * Stop filling a field from the source, on purpose: it becomes empty and
 * ordinary, ready for its own text. Never the sample's text, which belongs
 * to one record and would then show on every page drawn with this design.
 */
function writeOwn(field: FormField) {
  if (!field.name || isReadOnly(field)) return
  emit('update:modelValue', { field: field.name, value: FILLABLE_TYPES.has(String(field.type ?? '')) ? '' : null })
}

function updateDatetimeField(field: FormField, value: string) {
  if (!field.name) return;
  updateField(field.name, datetimeFromInput(value), field.type);
}

function multiselectValues(field: FormField): string[] {
  if (!field.name) return [];
  const value = props.modelValue[field.name];
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function toggleMultiselect(field: FormField, option: string, checked: boolean) {
  if (!field.name) return;
  const values = multiselectValues(field);
  const next = checked
    ? [...values.filter((value) => value !== option), option]
    : values.filter((value) => value !== option);
  updateField(field.name, next, field.type);
}

function referenceItems(
  field: FormField,
): Array<{ value: string; label: string }> {
  const ui = isObjectLike(field["x-ui"]) ? field["x-ui"] : {};
  const references = Array.isArray(ui.references) ? ui.references : [];
  return references.flatMap((item) => {
    if (!isObjectLike(item) || typeof item.uuid !== "string") return [];
    return [
      {
        value: item.uuid,
        label: typeof item.label === "string" ? item.label : item.uuid,
      },
    ];
  });
}

function referenceUuid(field: FormField): string {
  if (!field.name || !isObjectLike(props.modelValue[field.name])) return "";
  const uuid = (props.modelValue[field.name] as Record<string, unknown>).uuid;
  return typeof uuid === "string" ? uuid : "";
}

function updateReference(field: FormField, uuid: string) {
  if (!field.name || typeof field.target !== "string") return;
  updateField(field.name, { type: field.target, uuid }, field.type);
}

function variantValue(field: FormField): Record<string, unknown> {
  if (!field.name || !isObjectLike(props.modelValue[field.name])) return {};
  return props.modelValue[field.name] as Record<string, unknown>;
}

function variantItems(
  field: FormField,
): Array<{ value: string; label: string }> {
  const variants = isObjectLike(field.variants) ? field.variants : {};
  return Object.keys(variants).map((value) => ({
    value,
    label: value
      .replace(/[-_]/g, " ")
      .replace(/^./, (letter) => letter.toUpperCase()),
  }));
}

function updateVariantBranch(field: FormField, branch: string) {
  if (!field.name || typeof field.discriminator !== "string") return;
  updateField(field.name, { [field.discriminator]: branch }, field.type, true);
}

function updateVariantChild(field: FormField, child: string, value: unknown) {
  if (!field.name || typeof field.discriminator !== "string") return;
  const current = variantValue(field);
  updateField(
    field.name,
    {
      [field.discriminator]: current[field.discriminator],
      ...Object.fromEntries(
        activeVariantFields(field, current)
          .filter(
            (branchField) =>
              branchField.name && current[branchField.name] !== undefined,
          )
          .map((branchField) => [
            branchField.name as string,
            current[branchField.name as string],
          ]),
      ),
      [child]: value,
    },
    field.type,
  );
}

function podsValue(field: FormField): NestedPodValue[] {
  if (!field.name || !Array.isArray(props.modelValue[field.name])) return [];
  return props.modelValue[field.name] as NestedPodValue[];
}

function makeUlid(): string {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let timestamp = Date.now();
  let value = "";
  for (let index = 0; index < 10; index += 1) {
    value = alphabet[timestamp % 32] + value;
    timestamp = Math.floor(timestamp / 32);
  }
  for (let index = 0; index < 16; index += 1) {
    value += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return value;
}

function podWhitelistItems(
  field: FormField,
): Array<{ value: string; label: string }> {
  return (Array.isArray(field.pod_whitelist) ? field.pod_whitelist : [])
    .filter((slug): slug is string => typeof slug === "string")
    .map((slug) => ({ value: slug, label: slug.replace(/-/g, " ") }));
}

function podContractFields(field: FormField, slug: string): FormField[] {
  const contracts = isObjectLike(field.pod_contracts)
    ? field.pod_contracts
    : {};
  const contract = isObjectLike(contracts[slug]) ? contracts[slug] : {};
  return Array.isArray(contract.fields) ? (contract.fields as FormField[]) : [];
}

function updatePods(
  field: FormField,
  value: NestedPodValue[],
  structural = false,
) {
  if (!field.name) return;
  updateField(field.name, value, field.type, structural);
}

function addPod(field: FormField) {
  const slug = podWhitelistItems(field)[0]?.value;
  if (!slug) return;
  const propsValue = Object.fromEntries(
    podContractFields(field, slug)
      .filter((child) => child.name)
      .map((child) => [
        child.name as string,
        child.default ?? child.fixture ?? "",
      ]),
  );
  updatePods(
    field,
    [
      ...podsValue(field),
      { _uid: makeUlid(), pod_slug: slug, props: propsValue },
    ],
    true,
  );
}

function removePod(field: FormField, index: number) {
  updatePods(
    field,
    podsValue(field).filter((_, itemIndex) => itemIndex !== index),
    true,
  );
}

function movePod(field: FormField, index: number, offset: number) {
  const nextIndex = index + offset;
  const values = [...podsValue(field)];
  if (nextIndex < 0 || nextIndex >= values.length) return;
  const [item] = values.splice(index, 1);
  values.splice(nextIndex, 0, item);
  updatePods(field, values, true);
}

function updatePodSlug(field: FormField, index: number, slug: string) {
  updatePods(
    field,
    podsValue(field).map((item, itemIndex) =>
      itemIndex === index ? { ...item, pod_slug: slug, props: {} } : item,
    ),
    true,
  );
}

function updatePodProps(
  field: FormField,
  index: number,
  child: string,
  value: unknown,
) {
  updatePods(
    field,
    podsValue(field).map((item, itemIndex) =>
      itemIndex === index
        ? { ...item, props: { ...item.props, [child]: value } }
        : item,
    ),
  );
}

/**
 * How close the ceiling is, when it is close enough to matter.
 *
 * A field whose pod declared no advisory gets no counter until it is nearly
 * at its ceiling. Counting down from the ceiling all the way would present it
 * as a writing budget — "653 characters left" under a section intro — and the
 * ceiling is an absurdity guard, not an opinion about how long an intro should
 * be. Advertising it as room to fill would make it the second design number
 * the whole two-limit split exists to avoid.
 *
 * Near the ceiling that reverses: an editor about to be stopped should see it
 * coming rather than watch a keystroke silently fail.
 */
const CEILING_VISIBLE_FROM = 0.8

/** How much room is left, or how far past the design's advisory this is. */
function limitCountLabel(field: FormField): string {
  const limits = limitsOf(field)
  if (!limits || referenceIn(field)) return ''

  const length = charCount(props.modelValue[String(field.name ?? '')])

  if (limits.advisory === null) {
    if (limits.ceiling === null || length < limits.ceiling * CEILING_VISIBLE_FROM) return ''
    return `${limits.ceiling - length} left`
  }

  const remaining = limits.advisory - length
  return remaining >= 0 ? `${remaining} left` : `${-remaining} over`
}

/** Past the advisory reads as a warning, never as an error: it still saves. */
function isPastAdvisory(field: FormField): boolean {
  const advisory = limitsOf(field)?.advisory ?? null
  return advisory !== null && charCount(props.modelValue[String(field.name ?? '')]) > advisory
}

function isObjectLike(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isUiOnlyMergeField(name: string | undefined): boolean {
  return Boolean(name && name.startsWith("__"));
}

interface Condition {
  field: string;
  equals: unknown;
}

function isVisible(field: FormField) {
  // A pod may tie a field to another's value: `x-ui.showWhen: { field, equals }`.
  const shownWhen = (field as any)?.['x-ui']?.showWhen
  if (shownWhen && typeof shownWhen === 'object' && typeof shownWhen.field === 'string') {
    const value = dotGet(props.rootModelValue ?? props.modelValue, shownWhen.field)
    if (shownWhen.matches === 'booking-url') {
      if (typeof value !== 'string' || !calBookingPath(value)) return false
    } else if ('notEquals' in shownWhen) {
      if (value === shownWhen.notEquals) return false
    } else if (dotGet(props.modelValue, shownWhen.field) !== shownWhen.equals) return false
  }
  const cond = (field as { when?: Condition | Condition[] }).when
  if (!cond) return true
  const conditions = Array.isArray(cond) ? cond : [cond]
  return conditions.every((c) => dotGet(props.modelValue, c.field) === c.equals)
}

/** What a text colour is checked against: the chosen background, else the background the host renders. */
function contrastAgainstFor(field: FormField): string | undefined {
  const against = getA11yConfig(field)?.againstField
  if (!against) return undefined
  const chosen = props.modelValue[against]
  return typeof chosen === 'string' && chosen ? chosen : props.autoColors?.[against]
}

function shouldEmitMediaObject(field: FormField): boolean {
  const path = typeof field.path === "string" ? field.path.trim() : "";
  if (!path) return true;
  if (path.endsWith(".src") || path.endsWith(".url")) return false;
  if (path.includes(".")) return true;
  return path === field.name;
}

function isHidden(field: FormField): boolean {
  const ui = (field as any)?.["x-ui"];
  return Boolean(ui && typeof ui === "object" && ui.hidden === true);
}

function isReadOnly(field: FormField): boolean {
  if (props.readOnly) return true;

  const ui = (field as any)?.["x-ui"];
  return Boolean(ui && typeof ui === "object" && ui.readonly === true);
}

function getA11yConfig(
  field: FormField,
): { againstField?: string; kind?: string } | null {
  const explicit = (field as any)?.["x-a11y"];
  if (explicit && typeof explicit === "object") {
    return explicit as { againstField?: string; kind?: string };
  }
  const ui = (field as any)?.["x-ui"];
  const a11y = ui?.a11y;
  if (!a11y || typeof a11y !== "object") return null;
  return a11y as { againstField?: string; kind?: string };
}

function getGroupUiConfig(
  field: FormField,
): { collapsible?: boolean; defaultOpen?: boolean } | null {
  const ui = (field as any)?.["x-ui"];
  if (!ui || typeof ui !== "object") return null;
  return ui as { collapsible?: boolean; defaultOpen?: boolean };
}

function getPositionGridConfig(
  field: FormField,
): {
  verticalField?: string;
  horizontalField: string;
  mode: "text" | "block";
} | null {
  const ui = (field as any)?.["x-ui"];
  const verticalField = ui?.verticalField;
  const horizontalField = ui?.horizontalField;
  const mode = ui?.mode === "block" ? "block" : "text";
  if (typeof horizontalField !== "string") return null;
  return {
    verticalField:
      typeof verticalField === "string" ? verticalField : undefined,
    horizontalField,
    mode,
  };
}

function isGroupCollapsible(field: FormField): boolean {
  return getGroupUiConfig(field)?.collapsible !== false
}

function groupDefaultOpen(field: FormField): boolean {
  const configured = getGroupUiConfig(field)?.defaultOpen
  return typeof configured === 'boolean' ? configured : false
}

/**
 * Group cards stay user-driven, but a reveal may open one on top of its
 * default. The override map only ever grows for this form instance; a user
 * closing the card afterwards writes `false` back through the same map.
 */
const groupOpenOverrides = reactive<Record<string, boolean>>({})

function isGroupOpen(field: FormField): boolean {
  const name = String(field.name ?? '')
  return groupOpenOverrides[name] ?? groupDefaultOpen(field)
}

/**
 * Open everything between this form's surface and the addressed field.
 *
 * The first address segment names a field this form may hold directly, hold
 * inside a display group (a `__`-prefixed card is transparent for
 * addressing, so `stats` lives visually inside `__figures`), or not hold at
 * all (a nested form instance handles its own slice — the recursive
 * `reveal-field` pass-through in the template carries the request down).
 * A repeater address additionally opens the indexed row.
 */
function revealAddressedField(key: string): void {
  if (props.fieldPrefix) {
    if (!key.startsWith(`${props.fieldPrefix}.`)) return
    key = key.slice(props.fieldPrefix.length + 1)
  }
  const first = key.split('.')[0] ?? ''
  if (!first) return

  const openGroupsHolding = (fields: FormField[]): boolean => {
    for (const field of fields) {
      if (String(field.name ?? '') === first) {
        // The addressed field may BE a group — `cta.label` names the `cta`
        // group and its child. Returning early without opening it left the
        // control mounted but collapsed, which reads to an editor as the
        // click having done nothing.
        if (field.type === 'group') groupOpenOverrides[first] = true
        return true
      }
      if (field.type === 'group' && Array.isArray(field.children)) {
        if (openGroupsHolding(field.children as FormField[])) {
          groupOpenOverrides[String(field.name ?? '')] = true
          return true
        }
      }
    }
    return false
  }
  openGroupsHolding(props.fields)

  const owner = props.fields.find(field => String(field.name ?? '') === first)
    ?? findInGroups(props.fields, first)
  if (owner?.type === 'repeater') {
    const index = Number(key.split('.')[1])
    if (Number.isInteger(index)) {
      const row = listFor(first).value[index]
      if (row) setItemOpen(first, itemKey(row as RepeaterItem, index), true)
    }
  }
}

function findInGroups(fields: FormField[], name: string): FormField | undefined {
  for (const field of fields) {
    if (field.type === 'group' && Array.isArray(field.children)) {
      const hit = (field.children as FormField[]).find(child => String(child.name ?? '') === name)
        ?? findInGroups(field.children as FormField[], name)
      if (hit) return hit
    }
  }
  return undefined
}

watch(
  () => props.revealField,
  (request) => {
    if (!request?.key) return
    // Deferred a tick on purpose: with `immediate`, this first fires DURING
    // setup — the form mounts with the request already in hand when the
    // Fields tab opens from a preview click — and the repeater row state it
    // reaches for (`listFor`) is declared later in setup. Running eagerly
    // threw before initialization and silently cost the row its opening.
    void nextTick(() => revealAddressedField(request.key))
  },
  { immediate: true, deep: true },
)

/** A select the pod asks to be drawn as option cards (`x-ui.presentation: cards`). */
function isOptionCards(field: FormField): boolean {
  return (field as any)?.['x-ui']?.presentation === 'cards'
}

/** The cards' items: the select's options with the pod's one-line descriptions (`x-ui.descriptions`). */
function optionCardItems(field: FormField & { options?: Record<string, string> | string[] }) {
  const descriptions = ((field as any)?.['x-ui']?.descriptions ?? {}) as Record<string, string>
  return selectItems(field).map((item) => ({ ...item, description: descriptions[item.value] }))
}

function selectItems(field: FormField & { options?: Record<string, string> | string[] }) {
  const dynamicItems = dynamicSelectItems(field)
  if (dynamicItems.length > 0) return dynamicItems

  if (Array.isArray(field.options)) {
    return field.options.map((value) => ({ value, label: value }));
  }

  if (field.options && typeof field.options === "object") {
    return Object.entries(field.options).map(([value, label]) => ({
      value,
      label,
    }));
  }

  return [];
}

type DynamicSelectConfig =
  | {
      kind: "array-field";
      path: string;
      field: string;
      source?: "root" | "current";
    }
  | {
      kind: "chart-line-domain";
      path: string;
      source?: "root" | "current";
    };

function dynamicSelectItems(field: FormField) {
  const ui = (field as any)?.["x-ui"];
  const config = ui?.optionsFrom as DynamicSelectConfig | undefined;
  if (!config || typeof config !== "object" || typeof config.path !== "string")
    return [];

  const sourceModel =
    config.source === "current"
      ? props.modelValue
      : (props.rootModelValue ?? props.modelValue);

  const pushUnique = (
    items: Array<{ value: string; label: string }>,
    value: unknown,
  ) => {
    const normalized = String(value ?? "").trim();
    if (!normalized || items.some((item) => item.value === normalized)) return;
    items.push({ value: normalized, label: normalized });
  };

  const items: Array<{ value: string; label: string }> = [];
  const sourceValue = dotGet(sourceModel, config.path);

  if (config.kind === "array-field" && Array.isArray(sourceValue)) {
    for (const entry of sourceValue) {
      if (!entry || typeof entry !== "object") continue;
      pushUnique(items, (entry as Record<string, unknown>)[config.field]);
    }
    return items;
  }

  if (config.kind === "chart-line-domain" && Array.isArray(sourceValue)) {
    for (const series of sourceValue) {
      if (!series || typeof series !== "object") continue;
      const points = (series as Record<string, unknown>).points;
      if (!Array.isArray(points)) continue;
      for (const point of points) {
        if (!point || typeof point !== "object") continue;
        pushUnique(items, (point as Record<string, unknown>).x);
      }
    }
  }

  return items;
}

function colorSelectKeys(
  field: FormField & { options?: Record<string, string> | string[] },
): string[] {
  if (Array.isArray(field.options)) return field.options;
  if (field.options && typeof field.options === "object")
    return Object.keys(field.options);
  return [];
}

function sliderUnitFromLabel(label: unknown): "ms" | "s" | "" {
  const l = String(label ?? "").toLowerCase();
  if (!l) return "";
  if (l.includes("(ms)") || /\bms\b/.test(l) || l.includes("millisecond"))
    return "ms";
  if (l.includes("(s)") || /\bsec\b/.test(l) || l.includes("second"))
    return "s";
  return "";
}

function formatSliderValue(field: FormField): string {
  const name = field?.name;
  if (!name) return "";
  const v = props.modelValue[name];
  if (v === undefined || v === null || v === "") return "";
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);

  const unit = sliderUnitFromLabel((field as any)?.label);
  if (unit === "ms") {
    return `${Math.round(n)}ms`;
  }
  if (unit === "s") {
    const str = Number.isInteger(n)
      ? String(n)
      : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
    return `${str}s`;
  }
  return String(n);
}

function makeKey() {
  // stable-enough for UI lists; fixture data can also include its own keys
  return Math.random().toString(36).slice(2, 8);
}

type RepeaterItem = Record<string, unknown> & {
  _key?: string;
  _removing?: boolean;
};

function normaliseRepeater(value: unknown, current: RepeaterItem[] = []): RepeaterItem[] {
  if (!Array.isArray(value)) return [];

  const items = value as RepeaterItem[];
  const suppliedKeys = new Set(items.map((item) => item?._key));
  return items.map((item, index) => {
    // Unkeyed save echoes follow the local list, including any local reorder.
    const previousKey = current[index]?._key;
    const reusableKey = item?._design_item_key == null && !suppliedKeys.has(previousKey)
      ? previousKey
      : undefined;
    return { ...item, _key: item?._key ?? reusableKey ?? makeKey() };
  });
}

function cloneFormValue(value: unknown): unknown {
  if (value === undefined || value === null) return value;
  if (typeof value !== "object") return value;

  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

function firstSelectValue(field: FormField): string | undefined {
  const options = (
    field as FormField & { options?: Record<string, string> | string[] }
  ).options;
  if (Array.isArray(options)) return options[0];
  if (options && typeof options === "object") return Object.keys(options)[0];
  return undefined;
}

function defaultValueForRepeaterField(field: FormField): unknown {
  const fixture = (field as { fixture?: unknown }).fixture;
  if (fixture !== undefined) return cloneFormValue(fixture);

  const configuredDefault = (field as { default?: unknown }).default;
  if (configuredDefault !== undefined) return cloneFormValue(configuredDefault);

  if (field.type === "toggle") return false;
  if (field.type === "select") return firstSelectValue(field);
  if (field.type === "number") return 0;
  if (field.type === "group" && Array.isArray(field.fields)) {
    return field.fields.reduce<Record<string, unknown>>((next, child) => {
      if (!child.name) return next;
      const childValue = defaultValueForRepeaterField(child);
      if (childValue !== undefined) next[child.name] = childValue;
      return next;
    }, {});
  }

  return "";
}

function repeaterBlueprint(field: FormField): Record<string, unknown> {
  const explicitBlueprint = (field as { blueprint?: unknown }).blueprint;
  if (isObjectLike(explicitBlueprint)) return explicitBlueprint;
  if (field.type !== "repeater" || !Array.isArray(field.fields)) return {};

  return field.fields.reduce<Record<string, unknown>>((next, child) => {
    if (!child.name) return next;
    const value = defaultValueForRepeaterField(child);
    if (value !== undefined) next[child.name] = value;
    return next;
  }, {});
}

function identifiedRepeaterBlueprint(
  field: FormField,
): Record<string, unknown> {
  return identifyRepeaterBlueprint(field, repeaterBlueprint(field));
}

function repeaterMax(field: FormField): number | null {
  const max = Number((field as { max?: unknown }).max);
  return Number.isFinite(max) && max >= 0 ? max : null;
}

function canAddRepeaterItem(field: FormField): boolean {
  if (!field.name || props.readOnly) return false;
  const max = repeaterMax(field);
  return max === null || listFor(field.name).value.length < max;
}

const repeaterOpen = reactive<Record<string, Record<string, boolean>>>({});
function itemKey(item: RepeaterItem, idx: number): string {
  return String((item as any)?._design_item_key ?? (item as any)?._key ?? idx);
}
function isItemOpen(block: string, key: string): boolean {
  return Boolean(repeaterOpen[block]?.[key]);
}
function setItemOpen(block: string, key: string, open: boolean) {
  repeaterOpen[block] ??= {};
  repeaterOpen[block]![key] = open;
}
function toggleItemOpen(block: string, key: string) {
  setItemOpen(block, key, !isItemOpen(block, key));
}

function summarizeRepeaterItem(item: RepeaterItem, idx: number): string {
  const label = typeof item.label === "string" ? item.label : "";
  const prefix = typeof item.prefix === "string" ? item.prefix : "";
  const suffix = typeof item.suffix === "string" ? item.suffix : "";
  const value = item.value ?? item.end ?? item.start;
  const valueStr =
    typeof value === "number" || typeof value === "string" ? String(value) : "";

  if (label && valueStr) return `${label} — ${prefix}${valueStr}${suffix}`;
  if (label) return label;
  if (valueStr) return `${prefix}${valueStr}${suffix}`;
  return `Item #${idx + 1}`;
}

const lists = new Map<string, ShallowRef<RepeaterItem[]>>();
function listFor(block: string) {
  if (!lists.has(block))
    lists.set(block, shallowRef(normaliseRepeater(props.modelValue[block])));
  return lists.get(block)!;
}

function saveLocal(block: string) {
  const data = JSON.stringify(listFor(block).value);
  localStorage.setItem(`PodsPlayerBlockForm:${block}`, data);
}

function commitRepeaterValue(block: string, value: RepeaterItem[]) {
  if (isObjectLike(props.modelValue)) {
    props.modelValue[block] = value;
  }

  emit("update:modelValue", { field: block, value });
  saveLocal(block);
}

function initSortable(el: HTMLElement, name: string) {
  if ((el as any)._podsPlayerSortable) return;
  (el as any)._podsPlayerSortable = true;

  const list = listFor(name);
  Sortable.create(el, {
    animation: 150,
    handle: ".repeater-handle",
    draggable: ".repeater-card",
    ghostClass: "opacity-40",
    filter: "input, textarea, select, button, [contenteditable]",
    preventOnFilter: false,
    onEnd(evt) {
      if (props.readOnly) return;
      if (evt.oldIndex == null || evt.newIndex == null) return;
      const arr = [...list.value];
      const [moved] = arr.splice(evt.oldIndex, 1);
      arr.splice(evt.newIndex, 0, moved!);
      list.value = arr;
      commitRepeaterValue(name, arr);
    },
  });
}

function hoistUiOnlyGroupValues() {
  for (const field of props.fields) {
    if (
      field.type !== "group" ||
      !field.children?.length ||
      !isUiOnlyMergeField(field.name)
    )
      continue;
    const nested = props.modelValue[field.name];
    if (!isObjectLike(nested)) continue;

    for (const [child, value] of Object.entries(nested)) {
      if (props.modelValue[child] !== undefined || value === undefined)
        continue;
      emitUiOnlyRootUpdate(child, value);
    }
  }
}

function initializeRepeater(field: FormField) {
  if (field.type !== "repeater") return;
  if (props.readOnly) return;

  const modelValue = props.modelValue[field.name];

  if (modelValue && Array.isArray(modelValue) && modelValue.length > 0) {
    const list = listFor(field.name);
    list.value = normaliseRepeater(modelValue, list.value);
    localStorage.removeItem(`PodsPlayerBlockForm:${field.name}`);
  } else {
    const cached = localStorage.getItem(`PodsPlayerBlockForm:${field.name}`);
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        listFor(field.name).value = normaliseRepeater(parsed);
        emit("update:modelValue", { field: field.name, value: parsed });
      } catch {
        // ignore
      }
    }
  }
}

onMounted(() => {
  hoistUiOnlyGroupValues();
  for (const field of props.fields) initializeRepeater(field);
});

watch(
  () => props.modelValue,
  (newValue) => {
    hoistUiOnlyGroupValues();
    for (const field of props.fields) {
      if (field.type === "repeater") {
        const mv = newValue[field.name];
        if (mv && Array.isArray(mv) && mv.length > 0) {
          const list = listFor(field.name);
          list.value = normaliseRepeater(mv, list.value);
          localStorage.removeItem(`PodsPlayerBlockForm:${field.name}`);
        }
      }
    }
  },
  { deep: true, immediate: false },
);

function updateRepeaterItem(
  block: string,
  idx: number,
  child: string,
  value: unknown,
) {
  if (props.readOnly) return;

  const list = listFor(block);
  list.value = list.value.map((it, i) => {
    if (i !== idx) return it;
    if (isUiOnlyMergeField(child) && isObjectLike(value))
      return { ...it, ...value };
    return { ...it, [child]: value };
  });
  commitRepeaterValue(block, list.value);
}

function addRepeaterItem(
  block: string,
  blueprint: Record<string, unknown> = {},
  max?: number | null,
) {
  if (props.readOnly) return;

  const list = listFor(block);
  if (max !== null && max !== undefined && list.value.length >= max) return;

  const key = makeKey();
  const newItem = { _key: key, ...blueprint };
  list.value = [...list.value, newItem];
  setItemOpen(block, itemKey(newItem, list.value.length - 1), true);
  commitRepeaterValue(block, list.value);
}

function removeRepeaterItem(block: string, idx: number) {
  if (props.readOnly) return;

  const list = listFor(block);
  const item = list.value[idx];
  if (!item) return;

  const key = itemKey(item, idx);
  list.value = list.value.map((it, i) =>
    i === idx ? { ...it, _removing: true } : it,
  );
  setTimeout(() => {
    // The row can move while its removal animation runs.
    const remaining = list.value.filter((row, index) => itemKey(row, index) !== key);
    if (remaining.length === list.value.length) return;
    delete repeaterOpen[block]?.[key];
    list.value = remaining;
    commitRepeaterValue(block, list.value);
  }, 300);
}

function mergeGroupValue(groupName: string, child: string, value: unknown) {
  const current = isObjectLike(props.modelValue[groupName])
    ? (props.modelValue[groupName] as Record<string, unknown>)
    : {};
  const next =
    isUiOnlyMergeField(child) && isObjectLike(value)
      ? { ...current, ...value }
      : { ...current, [child]: value };
  if (
    next.presentation === "booking-modal" &&
    typeof next.url === "string" &&
    !calBookingPath(next.url)
  ) {
    next.presentation = "";
  }
  if (next.presentation === "booking-modal") next.openInNewTab = false;
  updateField(groupName, next, "group");
}

/** Keep control identities and recursive reveal requests on the same payload path. */
function fieldAddress(name: string | undefined, group = false): string | undefined {
  if (!name || (group && isUiOnlyMergeField(name))) return props.fieldPrefix
  return props.fieldPrefix ? `${props.fieldPrefix}.${name}` : name
}

function groupModelValue(groupName: string | undefined): Record<string, unknown> {
  if (!groupName || isUiOnlyMergeField(groupName)) return props.modelValue
  return (props.modelValue[groupName] as Record<string, unknown>) ?? {}
}

function emitUiOnlyRootUpdate(child: string, value: unknown) {
  if (props.readOnly) return;

  if (isUiOnlyMergeField(child) && isObjectLike(value)) {
    for (const [key, nestedValue] of Object.entries(value)) {
      emit("update:modelValue", { field: key, value: nestedValue });
    }
    return;
  }

  emit("update:modelValue", { field: child, value });
}

function handleGroupUpdate(
  groupName: string | undefined,
  child: string,
  value: unknown,
) {
  if (!groupName || isUiOnlyMergeField(groupName)) {
    emitUiOnlyRootUpdate(child, value);
    return;
  }

  mergeGroupValue(groupName, child, value);
}

function emitGroupPositionUpdate(
  field: FormField,
  value: {
    verticalPosition: "top" | "middle" | "bottom";
    horizontalPosition: "left" | "center" | "right";
  },
) {
  if (props.readOnly) return;

  const config = getPositionGridConfig(field);
  if (!config) return;
  emit("update:modelValue", {
    field: field.name || "__positionGrid",
    value: {
      ...(config.verticalField
        ? { [config.verticalField]: value.verticalPosition }
        : {}),
      [config.horizontalField]: value.horizontalPosition,
    },
  });
}

function updateRootPositionGrid(
  field: FormField,
  value: {
    verticalPosition: "top" | "middle" | "bottom";
    horizontalPosition: "left" | "center" | "right";
  },
) {
  const config = getPositionGridConfig(field);
  if (!config) return;
  if (config.verticalField)
    updateField(config.verticalField, value.verticalPosition, "select");
  updateField(config.horizontalField, value.horizontalPosition, "select");
}

function updatePositionGrid(
  field: FormField,
  value: {
    verticalPosition: "top" | "middle" | "bottom";
    horizontalPosition: "left" | "center" | "right";
  },
) {
  if (props.compositeFieldUpdates) {
    emitGroupPositionUpdate(field, value);
    return;
  }
  updateRootPositionGrid(field, value);
}
</script>

<template>
  <!--
    Fields hidden by a condition stay in the DOM (v-show, display: none), so
    "the last field" means the last one with no visible field after it;
    plain last:mb-0 left a double gap under a card whose final field was hidden.
  -->
  <template v-for="(field, idx) in fields" :key="field.name || `${field.type}-${idx}`">
    <div
      v-if="field.type === 'group' && isVisible(field) && !isHidden(field)"
      class="mb-4 [&:not(:has(~:not([style*=none])))]:mb-0"
      :data-au-field-group="fieldAddress(field.name)"
    >
      <UCollapsible
        v-if="isGroupCollapsible(field)"
        :open="isGroupOpen(field)"
        :unmount-on-hide="false"
        class="rounded-md border border-default"
        @update:open="(value) => { groupOpenOverrides[String(field.name ?? '')] = Boolean(value) }"
      >
        <template #default="{ open }">
          <UButton
            color="neutral"
            variant="ghost"
            block
            class="w-full justify-between rounded-md px-4 py-3"
          >
            <span class="text-sm font-semibold text-toned text-default">
              {{ field.label }}
            </span>
            <svg
              data-collapsible-caret="1"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              class="h-4 w-4 shrink-0 text-muted transition-transform text-dimmed"
              :class="{ 'rotate-180': open }"
              aria-hidden="true"
            >
              <path d="m5 7.5 5 5 5-5" />
            </svg>
          </UButton>
        </template>

        <template v-if="field.children?.length" #content>
          <div class="px-4 pb-4 space-y-4">
            <div class="space-y-4">
              <PodsPlayerBlockForm
                :auto-colors="autoColors"
                :fields="field.children"
                :model-value="groupModelValue(field.name as string | undefined)"
                :field-prefix="fieldAddress(field.name, true)"
                :root-model-value="rootModelValue || modelValue"
                :viewport="viewport"
                :composite-field-updates="true"
                :reveal-field="revealField"
                :field-notes="fieldNotes"
                :link-targets="linkTargets || []"
                :field-source="fieldSource"
                :media-items="mediaItems || []"
                :story-media-items="storyMediaItems || []"
                :library-media-items="libraryMediaItems || []"
                :media-source-mode="mediaSourceMode || 'playground'"
                :read-only="readOnly"
                @update:model-value="
                  ({ field: child, value }) =>
                    handleGroupUpdate(
                      field.name as string | undefined,
                      child,
                      value,
                    )
                "
                @update:viewport="(val) => emit('update:viewport', val)"
              />
            </div>
          </div>
        </template>
      </UCollapsible>
      <div v-else class="rounded-md border border-default p-4 space-y-4">
        <h3 class="text-sm font-semibold text-toned text-default">
          {{ field.label }}
        </h3>

        <PodsPlayerBlockForm
          v-if="field.children?.length"
          :auto-colors="autoColors"
          :fields="field.children"
          :model-value="groupModelValue(field.name as string | undefined)"
          :field-prefix="fieldAddress(field.name, true)"
          :root-model-value="rootModelValue || modelValue"
          :viewport="viewport"
          :composite-field-updates="true"
          :reveal-field="revealField"
          :field-notes="fieldNotes"
          :media-items="mediaItems || []"
          :story-media-items="storyMediaItems || []"
          :library-media-items="libraryMediaItems || []"
          :media-source-mode="mediaSourceMode || 'playground'"
          :link-targets="linkTargets || []"
          :field-source="fieldSource"
          @update:model-value="
            ({ field: child, value }) =>
              handleGroupUpdate(field.name as string | undefined, child, value)
          "
          @update:viewport="(val) => emit('update:viewport', val)"
        />
      </div>
    </div>

    <!-- Row: UI/layout primitive (does not store data) -->
    <div v-else-if="field.type === 'row' && isVisible(field) && !isHidden(field)" class="flex gap-3 mb-4 [&:not(:has(~:not([style*=none])))]:mb-0">
      <template v-for="(child, ci) in field.fields || []" :key="child.name || `${child.type}-${ci}`">
        <div :class="(child.width as string) || 'flex-1'">
          <PodsPlayerResponsiveField
            v-if="child.responsive"
            :field="child"
            :model-value="modelValue"
            :viewport="viewport || 'laptop'"
            @update:model-value="
              ({ field: name, value }) => updateField(name, value, child.type)
            "
            @update:viewport="(val) => emit('update:viewport', val)"
          />

          <UFormField
            v-else
            :label="child.type === 'slider' ? undefined : child.label"
            :data-au-field-control="fieldAddress(child.name)"
            class="mb-2"
          >
            <template v-if="limitCountLabel(child) || canFillFromSource(child)" #hint>
              <span class="flex items-center gap-2">
                <span
                  v-if="limitCountLabel(child)"
                  class="text-[11px] tabular-nums"
                  :class="isPastAdvisory(child) ? 'font-semibold text-amber-600' : 'text-muted'"
                  data-au-field-count
                >{{ limitCountLabel(child) }}</span>
                <UDropdownMenu v-if="canFillFromSource(child)" :items="fillFromItems(child)" :content="{ align: 'end' }">
                  <UButton size="xs" variant="link" color="neutral" icon="i-lucide-database" :label="fieldSource?.label" class="p-0 text-[11px]" data-testid="fill-from-source" />
                </UDropdownMenu>
              </span>
            </template>
            <template v-if="child.type === 'slider'" #label>
              <div class="flex items-center justify-between gap-2">
                <span>{{ child.label }}</span>
                <span class="text-xs text-muted tabular-nums">{{ formatSliderValue(child as any) }}</span>
              </div>
            </template>
            <PodsPlayerBoundField
              v-if="referenceIn(child)"
              :reference="referenceIn(child)!"
              :source="fieldSource"
              :read-only="isReadOnly(child)"
              @fill-from="(name) => fillFrom(child, name)"
              @write-own="writeOwn(child)"
            />
            <UInput
              v-else-if="child.type === 'input' || child.type === 'text'"
              class="w-full"
              size="sm"
              :model-value="modelValue[child.name as string]"
              @update:model-value="
                (val) => updateField(child.name as string, val, child.type)
              "
            />
            <UTextarea
              v-else-if="child.type === 'textarea'"
              class="w-full"
              size="sm"
              :model-value="modelValue[child.name as string]"
              @update:model-value="
                (val) => updateField(child.name as string, val, child.type)
              "
            />
            <PodsPlayerRichTextEditor
              v-else-if="child.type === 'rich-text' || child.type === 'wysiwyg'"
              :inline="child.inline === true"
              :model-value="modelValue[child.name as string] as string"
              :disabled="isReadOnly(child)"
              :placeholder="child.placeholder as string"
              @update:model-value="
                (val) => updateField(child.name as string, val, child.type)
              "
            />
            <PodsPlayerOptionCards
              v-else-if="child.type === 'select' && isOptionCards(child)"
              :model-value="modelValue[child.name as string]"
              :items="optionCardItems(child as any)"
              :default-value="(child as any).default as string | undefined"
              @update:model-value="(val) => updateField(child.name as string, val, child.type)"
            />
            <USelect
              v-else-if="child.type === 'select'"
              class="w-full"
              size="sm"
              :model-value="modelValue[child.name as string]"
              :placeholder="child.placeholder as any"
              :items="selectItems(child as any)"
              value-key="value"
              label-key="label"
              value-attribute="value"
              label-attribute="label"
              arrow
              @update:model-value="
                (val) => updateField(child.name as string, val, child.type)
              "
            />
            <UInputNumber
              v-else-if="child.type === 'input-number'"
              class="w-full"
              size="sm"
              :model-value="Number(modelValue[child.name as string]) || 0"
              :min="(child.min as number) ?? undefined"
              :max="(child.max as number) ?? undefined"
              :step="(child.step as number) ?? 1"
              @update:model-value="
                (val) => updateField(child.name as string, val, child.type)
              "
            />
            <USwitch
              v-else-if="child.type === 'toggle'"
              class="w-full"
              size="sm"
              :model-value="modelValue[child.name as string]"
              @update:model-value="
                (val) => updateField(child.name as string, val, child.type)
              "
            />
            <USlider
              v-else-if="child.type === 'slider'"
              class="w-full"
              size="sm"
              :model-value="Number(modelValue[child.name as string]) || 0"
              :min="(child.min as number) ?? 0"
              :max="(child.max as number) ?? 100"
              :step="(child.step as number) ?? 1"
              :tooltip="true"
              @update:model-value="
                (val) =>
                  updateField(
                    child.name as string,
                    Array.isArray(val) ? val[0] : val,
                    child.type,
                  )
              "
            />
            <PodsPlayerBrandColorPicker
              v-else-if="
                child.type === 'background-color' ||
                child.type === 'brand-color-picker' ||
                child.type === 'color-select'
              "
              :model-value="modelValue[child.name as string] as string"
              :output-mode="child.type === 'color-select' ? 'token' : (((child as any)['x-ui']?.outputMode as any) || 'hex')"
              :token-options="child.type === 'color-select' ? colorSelectKeys(child as any) : undefined"
              :contrast-against="contrastAgainstFor(child)"
              :enforce-aa-for-text="getA11yConfig(child)?.kind === 'text-aa'"
              :allow-auto="Boolean((child as any)['x-ui']?.allowAuto)"
              :allow-custom="(child as any)['x-ui']?.allowCustom !== false"
              :auto-label="((child as any)['x-ui']?.autoLabel as string) || undefined"
              :auto-color="autoColors?.[child.name as string]"
              :preview-mode="((child as any)['x-ui']?.previewMode as any) || 'swatch'"
              :preview-text="((child as any)['x-ui']?.previewText as string) || undefined"
              policy="disableTokens"
              @update:model-value="
                (val) => updateField(child.name as string, val, child.type)
              "
            />
            <PodsPlayerLinkPicker
              v-else-if="child.type === 'link'"
              :model-value="modelValue[child.name as string] as any"
              :targets="(linkTargets || []) as any"
              :read-only="readOnly"
              :placeholder="(child as any).placeholder"
              @update:model-value="(val) => updateField(child.name as string, val, child.type)"
            />
            <PodsPlayerMediaPicker
              v-else-if="child.type === 'medias'"
              :model-value="modelValue[child.name as string]"
              :constraint="(child as any)['x-ui']"
              :emit-object="shouldEmitMediaObject(child)"
              :allow-empty="(child as any)['x-ui']?.allowEmpty === true"
              :media-items="mediaItems || []"
              :story-media-items="storyMediaItems || []"
              :library-media-items="libraryMediaItems || []"
              :source-mode="mediaSourceMode || 'playground'"
              @update:model-value="
                (val) => updateField(child.name as string, val, child.type)
              "
            />
            <PodsPlayerGeoPointPicker
              v-else-if="child.type === 'geopoint'"
              :model-value="modelValue[child.name as string] as any"
              @update:model-value="
                (val) => updateField(child.name as string, val, child.type)
              "
            />
            <PodsPlayerIconSourceField
              v-else-if="child.type === 'icon-source'"
              :model-value="modelValue[child.name as string]"
              :disabled="isReadOnly(child)"
              @update:model-value="
                (val) => updateField(child.name as string, val, child.type)
              "
            />
            <UInput
              v-else
              class="w-full"
              size="sm"
              :model-value="modelValue[child.name as string]"
              @update:model-value="
                (val) => updateField(child.name as string, val, child.type)
              "
            />
            <p
              v-if="noticeFor(child)"
              class="mt-1 text-xs text-amber-600"
              data-au-field-limit-notice
            >{{ noticeFor(child) }}</p>
            <p
              v-if="noteFor(child)"
              class="mt-1 flex items-start gap-1 text-xs"
              style="color: var(--pg-fg-meta, #6b7280)"
              data-testid="field-a11y-note"
            >
              <span aria-hidden="true">ⓘ</span>
              <span>{{ noteFor(child) }}</span>
            </p>
          </UFormField>
        </div>
      </template>
    </div>

    <PodsPlayerResponsiveField
      v-else-if="field.responsive && !isHidden(field)"
      v-show="isVisible(field)"
      class="mb-4 [&:not(:has(~:not([style*=none])))]:mb-0"
      :field="field"
      :model-value="modelValue"
      :viewport="viewport || 'laptop'"
      @update:model-value="
        ({ field: name, value }) => updateField(name, value, field.type)
      "
      @update:viewport="(val) => emit('update:viewport', val)"
    />

    <UFormField
      v-else-if="!isHidden(field)"
      v-show="isVisible(field)"
      :label="field.type === 'slider' ? undefined : field.label"
      :data-au-field-control="fieldAddress(field.name)"
      class="mb-4 [&:not(:has(~:not([style*=none])))]:mb-0"
    >
      <template v-if="limitCountLabel(field) || canFillFromSource(field)" #hint>
        <span class="flex items-center gap-2">
          <span
            v-if="limitCountLabel(field)"
            class="text-[11px] tabular-nums"
            :class="isPastAdvisory(field) ? 'font-semibold text-amber-600' : 'text-muted'"
            data-au-field-count
          >{{ limitCountLabel(field) }}</span>
          <UDropdownMenu v-if="canFillFromSource(field)" :items="fillFromItems(field)" :content="{ align: 'end' }">
            <UButton size="xs" variant="link" color="neutral" icon="i-lucide-database" :label="fieldSource?.label" class="p-0 text-[11px]" data-testid="fill-from-source" />
          </UDropdownMenu>
        </span>
      </template>
      <template v-if="field.type === 'slider'" #label>
        <div class="flex items-center justify-between gap-2">
          <span>{{ field.label }}</span>
          <span class="text-xs text-muted tabular-nums">{{ formatSliderValue(field as any) }}</span>
        </div>
      </template>
      <PodsPlayerBoundField
        v-if="referenceIn(field)"
        :reference="referenceIn(field)!"
        :source="fieldSource"
        :read-only="isReadOnly(field)"
        @fill-from="(name) => fillFrom(field, name)"
        @write-own="writeOwn(field)"
      />
      <PodsPlayerPositionPicker
        v-else-if="field.type === 'position-grid'"
        :vertical="
          modelValue[
            getPositionGridConfig(field)?.verticalField as string
          ] as string
        "
        :horizontal="
          modelValue[
            getPositionGridConfig(field)?.horizontalField as string
          ] as string
        "
        :mode="getPositionGridConfig(field)?.mode"
        :axis="
          getPositionGridConfig(field)?.verticalField ? 'both' : 'horizontal'
        "
        :disabled="isReadOnly(field)"
        @update="(val) => updatePositionGrid(field, val)"
      />
      <UInput
        v-else-if="field.type === 'input' || field.type === 'text'"
        class="w-full"
        size="sm"
        :disabled="isReadOnly(field)"
        :model-value="modelValue[field.name]"
        @update:model-value="(val) => updateField(field.name, val, field.type)"
      />
      <UInput
        v-else-if="field.type === 'datetime'"
        class="w-full"
        type="datetime-local"
        :name="field.name"
        :aria-label="field.label || field.name"
        size="sm"
        :disabled="isReadOnly(field)"
        :model-value="datetimeInputValue(modelValue[field.name])"
        @update:model-value="
          (val) => updateDatetimeField(field, String(val || ''))
        "
      />
      <fieldset
        v-else-if="field.type === 'multiselect'"
        class="space-y-2"
        :disabled="isReadOnly(field)"
      >
        <label
          v-for="item in selectItems(field as any)"
          :key="item.value"
          class="flex items-center gap-2 text-sm"
        >
          <input
            type="checkbox"
            :name="field.name"
            :value="item.value"
            :checked="multiselectValues(field).includes(item.value)"
            @change="
              (event) =>
                toggleMultiselect(
                  field,
                  item.value,
                  (event.target as HTMLInputElement).checked,
                )
            "
          />
          <span>{{ item.label }}</span>
        </label>
      </fieldset>
      <div v-else-if="field.type === 'reference'" class="space-y-2">
        <USelect
          v-if="referenceItems(field).length"
          class="w-full"
          :name="field.name"
          :aria-label="field.label || field.name"
          size="sm"
          :disabled="isReadOnly(field)"
          :model-value="referenceUuid(field)"
          :items="referenceItems(field)"
          value-key="value"
          label-key="label"
          @update:model-value="
            (uuid) => updateReference(field, String(uuid || ''))
          "
        />
        <UInput
          v-else
          class="w-full"
          :name="field.name"
          :aria-label="field.label || field.name"
          size="sm"
          :disabled="isReadOnly(field)"
          :model-value="referenceUuid(field)"
          :placeholder="`${String(field.target || 'record')} UUID`"
          @update:model-value="
            (uuid) => updateReference(field, String(uuid || ''))
          "
        />
        <p class="text-xs text-gray-500">Typed target: {{ field.target }}</p>
      </div>
      <div v-else-if="field.type === 'variant'" class="space-y-3">
        <USelect
          class="w-full"
          :name="field.name"
          :aria-label="field.label || field.name"
          size="sm"
          :disabled="isReadOnly(field)"
          :model-value="variantValue(field)[field.discriminator as string]"
          :items="variantItems(field)"
          value-key="value"
          label-key="label"
          @update:model-value="
            (branch) => updateVariantBranch(field, String(branch || ''))
          "
        />
        <PodsPlayerBlockForm
          v-if="activeVariantFields(field, variantValue(field)).length"
          :fields="activeVariantFields(field, variantValue(field))"
          :model-value="variantValue(field)"
          :link-targets="linkTargets || []"
          :field-source="fieldSource"
          :root-model-value="rootModelValue || modelValue"
          :viewport="viewport"
          :read-only="readOnly"
          @update:model-value="
            ({ field: child, value }) => updateVariantChild(field, child, value)
          "
        />
      </div>
      <div
        v-else-if="field.type === 'pods'"
        class="space-y-3"
        data-testid="pods-field-control"
      >
        <div
          v-for="(pod, podIndex) in podsValue(field)"
          :key="pod._uid"
          class="rounded-md border border-gray-200 p-3 dark:border-gray-700"
        >
          <div class="mb-3 flex items-center gap-2">
            <USelect
              class="flex-1"
              :name="`${field.name}-${podIndex}-slug`"
              :aria-label="`${field.label || field.name} ${podIndex + 1} type`"
              size="sm"
              :disabled="isReadOnly(field)"
              :model-value="pod.pod_slug"
              :items="podWhitelistItems(field)"
              value-key="value"
              label-key="label"
              @update:model-value="
                (slug) => updatePodSlug(field, podIndex, String(slug || ''))
              "
            />
            <UButton
              size="xs"
              variant="ghost"
              aria-label="Move pod up"
              :disabled="podIndex === 0"
              @click="movePod(field, podIndex, -1)"
              >↑</UButton
            >
            <UButton
              size="xs"
              variant="ghost"
              aria-label="Move pod down"
              :disabled="podIndex === podsValue(field).length - 1"
              @click="movePod(field, podIndex, 1)"
              >↓</UButton
            >
            <UButton
              size="xs"
              variant="ghost"
              aria-label="Remove pod"
              @click="removePod(field, podIndex)"
              >×</UButton
            >
          </div>
          <p class="mb-2 text-[11px] text-gray-500">{{ pod._uid }}</p>
          <PodsPlayerBlockForm
            v-if="podContractFields(field, pod.pod_slug).length"
            :fields="podContractFields(field, pod.pod_slug)"
            :model-value="pod.props"
          :link-targets="linkTargets || []"
          :field-source="fieldSource"
            :root-model-value="rootModelValue || modelValue"
            :viewport="viewport"
            :read-only="readOnly"
            @update:model-value="
              ({ field: child, value }) =>
                updatePodProps(field, podIndex, child, value)
            "
          />
        </div>
        <UButton
          size="sm"
          variant="outline"
          :aria-label="`Add ${field.label || 'pod'}`"
          :disabled="isReadOnly(field)"
          @click="addPod(field)"
        >
          Add {{ field.label || "pod" }}
        </UButton>
      </div>
      <UTextarea
        v-else-if="field.type === 'textarea'"
        class="w-full"
        size="sm"
        :disabled="isReadOnly(field)"
        :model-value="modelValue[field.name]"
        @update:model-value="(val) => updateField(field.name, val, field.type)"
      />
      <PodsPlayerRichTextEditor
        v-else-if="field.type === 'rich-text' || field.type === 'wysiwyg'"
        :inline="field.inline === true"
        :model-value="modelValue[field.name] as string"
        :disabled="isReadOnly(field)"
        :placeholder="field.placeholder as string"
        @update:model-value="(val) => updateField(field.name, val, field.type)"
      />
      <PodsPlayerOptionCards
        v-else-if="field.type === 'select' && isOptionCards(field)"
        :model-value="modelValue[field.name]"
        :items="optionCardItems(field as any)"
        :default-value="(field as any).default as string | undefined"
        :disabled="isReadOnly(field)"
        @update:model-value="(val) => updateField(field.name, val, field.type)"
      />
      <USelect
        v-else-if="field.type === 'select'"
        class="w-full"
        size="sm"
        :disabled="isReadOnly(field)"
        :model-value="modelValue[field.name]"
        :placeholder="field.placeholder as any"
        :items="selectItems(field as any)"
        value-key="value"
        label-key="label"
        value-attribute="value"
        label-attribute="label"
        arrow
        @update:model-value="(val) => updateField(field.name, val, field.type)"
      />
      <PodsPlayerBrandColorPicker
        v-else-if="field.type === 'color-select'"
        :model-value="modelValue[field.name] as string"
        output-mode="token"
        :token-options="colorSelectKeys(field as any)"
        @update:model-value="(val) => updateField(field.name, val, field.type)"
      />
      <UInputNumber
        v-else-if="field.type === 'input-number'"
        class="w-full"
        size="sm"
        :disabled="isReadOnly(field)"
        :model-value="Number(modelValue[field.name]) || 0"
        :min="(field.min as number) ?? undefined"
        :max="(field.max as number) ?? undefined"
        :step="(field.step as number) ?? 1"
        @update:model-value="(val) => updateField(field.name, val, field.type)"
      />
      <UInput
        v-else-if="field.type === 'number'"
        class="w-full"
        type="number"
        size="sm"
        :disabled="isReadOnly(field)"
        :model-value="modelValue[field.name]"
        @update:model-value="(val) => updateField(field.name, val, field.type)"
      />
      <USwitch
        v-else-if="field.type === 'toggle'"
        class="w-full"
        size="sm"
        :disabled="isReadOnly(field)"
        :model-value="modelValue[field.name]"
        @update:model-value="(val) => updateField(field.name, val, field.type)"
      />
      <USlider
        v-else-if="field.type === 'slider'"
        class="w-full"
        size="sm"
        :disabled="isReadOnly(field)"
        :model-value="Number(modelValue[field.name]) || 0"
        :min="(field.min as number) ?? 0"
        :max="(field.max as number) ?? 100"
        :step="(field.step as number) ?? 1"
        :tooltip="true"
        @update:model-value="
          (val) =>
            updateField(
              field.name,
              Array.isArray(val) ? val[0] : val,
              field.type,
            )
        "
      />
      <PodsPlayerBrandColorPicker
        v-else-if="
          field.type === 'background-color' ||
          field.type === 'brand-color-picker'
        "
        :model-value="modelValue[field.name] as string"
        :output-mode="((field as any)['x-ui']?.outputMode as any) || 'hex'"
        :token-options="((field as any)['x-ui']?.tokenOptions as string[]) || undefined"
        :contrast-against="contrastAgainstFor(field)"
        :enforce-aa-for-text="getA11yConfig(field)?.kind === 'text-aa'"
        :allow-auto="Boolean((field as any)['x-ui']?.allowAuto)"
        :allow-custom="(field as any)['x-ui']?.allowCustom !== false"
        :auto-label="((field as any)['x-ui']?.autoLabel as string) || undefined"
        :auto-color="autoColors?.[field.name]"
        :preview-mode="((field as any)['x-ui']?.previewMode as any) || 'swatch'"
        :preview-text="
          ((field as any)['x-ui']?.previewText as string) || undefined
        "
        policy="disableTokens"
        @update:model-value="(val) => updateField(field.name, val, field.type)"
      />
      <PodsPlayerMediaPicker
        v-else-if="field.type === 'medias'"
        :model-value="modelValue[field.name]"
        :constraint="(field as any)['x-ui']"
        :emit-object="shouldEmitMediaObject(field)"
        :allow-empty="(field as any)['x-ui']?.allowEmpty === true"
        :media-items="mediaItems || []"
        :story-media-items="storyMediaItems || []"
        :library-media-items="libraryMediaItems || []"
        :source-mode="mediaSourceMode || 'playground'"
        @update:model-value="(val) => updateField(field.name, val, field.type)"
      />
      <PodsPlayerLinkPicker
        v-else-if="field.type === 'link'"
        :model-value="modelValue[field.name] as any"
        :targets="(linkTargets || []) as any"
        :read-only="readOnly"
        :placeholder="(field as any).placeholder"
        @update:model-value="(val) => updateField(field.name, val, field.type)"
      />
      <PodsPlayerGeoPointPicker
        v-else-if="field.type === 'geopoint'"
        :model-value="modelValue[field.name] as any"
        @update:model-value="(val) => updateField(field.name, val, field.type)"
      />
      <PodsPlayerIconSourceField
        v-else-if="field.type === 'icon-source'"
        :model-value="modelValue[field.name]"
        :disabled="isReadOnly(field)"
        @update:model-value="(val) => updateField(field.name, val, field.type)"
      />

      <!-- Repeater -->
      <div v-else-if="field.type === 'repeater'">
        <div
          class="space-y-3"
          :ref="(el) => el && initSortable(el as HTMLElement, field.name)"
        >
          <div
            v-for="(item, idx) in listFor(field.name).value"
            :key="itemKey(item, idx)"
            class="repeater-card rounded-md border border-default p-3 transition-opacity"
            :class="{ 'opacity-30': (item as any)._removing }"
            :data-au-field-row="`${fieldAddress(field.name)}.${idx}`"
          >
            <UCollapsible
              :open="isItemOpen(field.name, itemKey(item as any, idx))"
              @update:open="
                (v) =>
                  setItemOpen(field.name, itemKey(item as any, idx), Boolean(v))
              "
              :unmount-on-hide="true"
            >
              <template #default="{ open }">
                <div class="flex items-start justify-between gap-2">
                  <span class="repeater-handle cursor-grab text-dimmed pt-0.5" @click.stop>
                    <UIcon name="i-lucide-grip-vertical" class="w-4 h-4" />
                  </span>
                  <button type="button" class="flex-1 text-left min-w-0">
                    <div class="flex items-center gap-2 min-w-0">
                      <div class="min-w-0">
                        <div class="text-xs font-semibold text-toned text-default">
                          {{ field.label }} #{{ idx + 1 }}
                        </div>
                        <div class="text-xs text-muted text-dimmed truncate">
                          {{ summarizeRepeaterItem(item as any, idx) }}
                        </div>
                      </div>
                    </div>
                  </button>

                  <div class="flex items-center gap-1 shrink-0">
                    <UButton
                      color="neutral"
                      variant="ghost"
                      size="xs"
                      aria-label="Toggle repeater item"
                      @click.stop="
                        toggleItemOpen(field.name, itemKey(item as any, idx))
                      "
                    >
                      <svg
                        data-collapsible-caret="1"
                        viewBox="0 0 20 20"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        class="h-4 w-4 transition-transform"
                        :class="{ 'rotate-180': open }"
                        aria-hidden="true"
                      >
                        <path d="m5 7.5 5 5 5-5" />
                      </svg>
                    </UButton>
                    <UButton
                      color="neutral"
                      variant="ghost"
                      size="xs"
                      icon="i-lucide-trash"
                      aria-label="Remove item"
                      @click.stop="removeRepeaterItem(field.name, idx)"
                    />
                  </div>
                </div>
              </template>

              <template #content>
                <div class="pt-3 space-y-3">
                  <PodsPlayerBlockForm
                    :fields="(field.fields || []) as any"
                    :model-value="(item as any)"
                    :field-prefix="`${fieldAddress(field.name)}.${idx}`"
                    :root-model-value="rootModelValue || modelValue"
                    :viewport="viewport"
                    :composite-field-updates="true"
                    :reveal-field="revealField"
                    :media-items="mediaItems || []"
                    :story-media-items="storyMediaItems || []"
                    :library-media-items="libraryMediaItems || []"
                    :media-source-mode="mediaSourceMode || 'playground'"
          :link-targets="linkTargets || []"
          :field-source="fieldSource"
                    @update:model-value="({ field: child, value }) => updateRepeaterItem(field.name, idx, child, value)"
                    @update:viewport="(val) => emit('update:viewport', val)"
                  />
                </div>
              </template>
            </UCollapsible>
          </div>
        </div>

        <UButton
          class="mt-3"
          size="sm"
          variant="outline"
          icon="i-lucide-plus"
          :disabled="!canAddRepeaterItem(field)"
          @click="
            addRepeaterItem(
              field.name,
              identifiedRepeaterBlueprint(field),
              repeaterMax(field),
            )
          "
        >
          Add {{ field.label }}
        </UButton>
        <p v-if="!canAddRepeaterItem(field)" class="mt-2 text-xs text-muted text-dimmed">
          Maximum {{ repeaterMax(field) }} {{ field.label || 'items' }} reached.
        </p>
      </div>
      <p
        v-if="noticeFor(field)"
        class="mt-1 text-xs text-amber-600"
        data-au-field-limit-notice
      >{{ noticeFor(field) }}</p>
      <p
        v-if="noteFor(field)"
        class="mt-1 flex items-start gap-1 text-xs"
        style="color: var(--pg-fg-meta, #6b7280)"
        data-testid="field-a11y-note"
      >
        <span aria-hidden="true">ⓘ</span>
        <span>{{ noteFor(field) }}</span>
      </p>
    </UFormField>
  </template>
</template>

<style scoped>
.repeater-card {
  transition: opacity 0.3s ease;
}
</style>
