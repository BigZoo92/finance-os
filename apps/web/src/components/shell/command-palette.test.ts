// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { buildPaletteSections, isEditableTarget } from './command-palette'

describe('command palette sections', () => {
  it('starts with the universes, then the current domain', () => {
    const sections = buildPaletteSections('rift', 'demo')
    expect(sections[0]?.id).toBe('univers')
    expect(sections[0]?.links.map(link => link.to)).toEqual([
      '/',
      '/finance',
      '/maison',
      '/rift',
      '/chess',
    ])
    // The current domain's sections come next, then Finance.
    const domains = sections.slice(1).map(section => section.id.split(':')[0])
    expect(domains.slice(0, 3)).toEqual(['rift', 'rift', 'rift'])
    expect(domains[domains.findIndex(domain => domain !== 'rift')]).toBe('finance')
  })

  it('lists RIFT//OS and CHESS LAB sections, owner pages for the owner only', () => {
    const demoLinks = buildPaletteSections(null, 'demo').flatMap(section => section.links)
    const adminLinks = buildPaletteSections(null, 'admin').flatMap(section => section.links)
    for (const path of ['/rift/parties', '/rift/records', '/chess/ouvertures', '/chess/parcours']) {
      expect(demoLinks.some(link => link.to === path)).toBe(true)
    }
    expect(demoLinks.some(link => link.to === '/chess/reglages')).toBe(false)
    expect(adminLinks.some(link => link.to === '/chess/reglages')).toBe(true)
    for (const path of ['/rift/duo', '/chess/entrainement']) {
      expect(demoLinks.some(link => link.to === path)).toBe(false)
      expect(adminLinks.some(link => link.to === path)).toBe(true)
    }
  })

  it('keeps Finance pages reachable from anywhere and hides owner pages from visitors', () => {
    const demoLinks = buildPaletteSections(null, 'demo').flatMap(section => section.links)
    const adminLinks = buildPaletteSections(null, 'admin').flatMap(section => section.links)
    expect(demoLinks.some(link => link.to === '/depenses')).toBe(true)
    expect(demoLinks.some(link => link.to === '/sante')).toBe(false)
    expect(adminLinks.some(link => link.to === '/sante')).toBe(true)
  })

  it('never lists a destination twice', () => {
    for (const current of ['finance', 'rift', 'chess', null] as const) {
      const links = buildPaletteSections(current, 'admin').flatMap(section => section.links)
      expect(new Set(links.map(link => link.to)).size).toBe(links.length)
    }
  })
})

describe('command palette editable-field guard', () => {
  it('treats form controls as editable', () => {
    expect(isEditableTarget(document.createElement('input'))).toBe(true)
    expect(isEditableTarget(document.createElement('textarea'))).toBe(true)
    expect(isEditableTarget(document.createElement('select'))).toBe(true)
  })

  it('treats contenteditable regions and their children as editable', () => {
    const region = document.createElement('div')
    region.setAttribute('contenteditable', 'true')
    const child = document.createElement('span')
    region.appendChild(child)
    document.body.appendChild(region)
    expect(isEditableTarget(region)).toBe(true)
    expect(isEditableTarget(child)).toBe(true)
    region.remove()

    const disabled = document.createElement('div')
    disabled.setAttribute('contenteditable', 'false')
    document.body.appendChild(disabled)
    expect(isEditableTarget(disabled)).toBe(false)
    disabled.remove()
  })

  it('lets the shortcut fire from non-editable targets', () => {
    expect(isEditableTarget(document.body)).toBe(false)
    expect(isEditableTarget(document.createElement('button'))).toBe(false)
    expect(isEditableTarget(null)).toBe(false)
  })
})
