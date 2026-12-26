import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import Toolbar from '../../app/components/pods-player/PodsPlayerCanvasToolbar.vue'
import shell from '../../app/components/pods-player/PodsPlayerPlaygroundShell.vue?raw'

describe('website section preview', () => {
  it('ignores a saved story preference for both the toolbar and the preview', () => {
    expect(shell).toContain('props.documentFlowPresentation ? null : scrollMode.value')
    expect(shell).toContain(':scroll-mode="storyScrollMode"')
    expect(shell).toContain('v-else-if="storyScrollMode"')
  })

  it('hides Scroll mode on websites and keeps the switch working for stories', async () => {
    const wrapper = mount(Toolbar, {
      props: {
        packLabel: 'Pack',
        podLabel: 'Pod',
        viewport: 'laptop',
        podListCollapsed: false,
        fieldPanelCollapsed: false,
        scrollMode: null,
        hasChanges: false,
        mode: 'sfc',
        supportedModes: ['sfc'],
        showFixtures: false,
        showPropsTab: false,
        showYamlTab: false,
      },
      global: { stubs: { UIcon: true, UPopover: true, URadioGroup: true, USwitch: true } },
    })
    const button = '[title="Scroll mode"]'
    expect(wrapper.find(button).exists()).toBe(false)
    await wrapper.setProps({ scrollMode: false })
    await wrapper.get(button).trigger('click')
    expect(wrapper.emitted('toggleScrollMode')).toHaveLength(1)
    await wrapper.setProps({ scrollMode: true })
    expect(wrapper.find(button).exists()).toBe(true)
    wrapper.unmount()
  })
})
