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
    // RIFT//OS has only its entry page so far, already in Univers: Finance follows.
    expect(sections[1]?.id.startsWith('finance:')).toBe(true)
  })

  it('keeps Finance pages reachable from anywhere and hides owner pages from visitors', () => {
    const demoLinks = buildPaletteSections(null, 'demo').flatMap(section => section.links)
    const adminLinks = buildPaletteSections(null, 'admin').flatMap(section => section.links)
    expect(demoLinks.some(link => link.to === '/depenses')).toBe(true)
    expect(demoLinks.some(link => link.to === '/sante')).toBe(false)
    expect(adminLinks.some(link => link.to === '/sante')).toBe(true)
  })

  it('never lists a destination twice', () => {
    const links = buildPaletteSections('finance', 'admin').flatMap(section => section.links)
    expect(new Set(links.map(link => link.to)).size).toBe(links.length)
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
