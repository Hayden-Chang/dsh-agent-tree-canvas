/** Generated nodes reflow the tree and every programmatic move is animated. */
import { createElement, useLayoutEffect, useRef } from 'react'
import type { ButtonHTMLAttributes, ComponentProps, ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { CanvasId, CanvasNode } from '../src/types.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { CanvasState } from '../src/client/controller.ts'
import type { CanvasNavigation } from '../src/client/navigation.ts'
import { CanvasPage } from '../src/client/view.tsx'
import { treeLayout } from '../src/client/layout.ts'

vi.mock('@deepseek-ai/dsh-client-ui-primitives', async () => {
  const { createElement } = await import('react')
  const icon = () => createElement('svg')
  return {
    Button: ({ size: _size, variant: _variant, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { size?: string; variant?: string }) => createElement('button', props),
    Input: (props: object) => createElement('input', props),
    Menu: ({ anchor }: { anchor: ReactNode }) => anchor,
    Tooltip: ({ children }: { children: ReactNode }) => children,
    Modal: () => null, Toast: () => null, MarkdownText: () => null,
    IconTrashOutlineRegular: icon, IconBranchOutlineRegular: icon, IconSearchOutlineRegular: icon,
    IconChevronDownOutlineRegular: icon, IconEditOutlineRegular: icon,
  }
})

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })
type PageProps = ComponentProps<typeof CanvasPage>
type Owner = Parameters<PageProps['renderSlot']>[1]

function Card({ node, onFocus, onMeasure }: Owner) {
  const ref = useRef<HTMLElement | null>(null)
  const height = node.collapsed ? 56 : 320
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null) return
    Object.defineProperties(element, {
      offsetLeft: { configurable: true, get: () => Number.parseFloat(element.style.left) },
      offsetTop: { configurable: true, get: () => Number.parseFloat(element.style.top) },
      offsetWidth: { configurable: true, value: 560 },
      offsetHeight: { configurable: true, value: height },
    })
    onMeasure?.(node.sessionId, { width: 560, height, summaryOnly: false })
  }, [node.sessionId, height, onMeasure])
  return createElement('article', { 'data-canvas-session': node.sessionId, ref,
    style: { position: 'absolute', left: node.x, top: node.y } },
  createElement('button', { onClick: onFocus }, `Focus ${node.sessionId}`))
}

function node(id: string, parent: string | null, x: number, y: number, collapsed = false): CanvasNode {
  return { sessionId: id as SessionId, parentId: parent as SessionId | null, forkSeq: parent === null ? null : 10,
    title: id, x, y, mode: 'chat', collapsed }
}

function fixture(nodes: CanvasNode[]) {
  const id = 'motion-canvas' as CanvasId
  let state: CanvasState = { canvases: [{ id, title: 'Motion', nodes, revision: 1 }], activeId: id,
    loading: false, failed: false, busy: false, viewportTarget: null, fitRequest: null, mapping: null,
    summaryOnly: [], summaries: {}, drafts: {}, saveStates: {}, generating: [], sourceTarget: null, quoteChoices: null, notice: null }
  let navigation!: CanvasNavigation
  const arrange = vi.fn(async () => {})
  const owners = new Map<SessionId, Owner>()
  const renderSlot = vi.fn((_key: string, owner: Owner) => { owners.set(owner.node.sessionId, owner); return createElement(Card, owner) })
  const props = { useCanvas: (selector: (value: CanvasState) => unknown) => selector(state), renderSlot,
    arrange, bindNavigation: (_element: HTMLElement, actions: CanvasNavigation) => { navigation = actions; return () => {} },
    t: (key: string) => key } as unknown as PageProps
  const ui = render(createElement(CanvasPage, props))
  const viewport = ui.getByLabelText('canvas'), world = ui.container.querySelector<HTMLElement>('[data-canvas-world]')!
  Object.defineProperties(viewport, { clientWidth: { value: 1200 }, clientHeight: { value: 800 } })
  return { ...ui, world, owners, navigation, arrange, renderSlot,
    canvas: () => state.canvases[0]!,
    publish: (nodes: CanvasNode[], extra: Partial<CanvasState> = {}) => {
      state = { ...state, ...extra, canvases: [{ ...state.canvases[0]!, revision: state.canvases[0]!.revision + 1, nodes }] }
      ui.rerender(createElement(CanvasPage, props))
    } }
}

it('reflows the whole tree once a generated node has settled at its real size', async () => {
  vi.useFakeTimers()
  const f = fixture([node('A', null, 100, 80), node('B', 'A', 740, 80)])
  expect(f.renderSlot).toHaveBeenCalledTimes(2)
  expect(f.arrange).not.toHaveBeenCalled()

  act(() => f.publish([node('A', null, 100, 80), node('B', 'A', 740, 80), node('C', 'B', 1380, 780)]))
  // The new card may briefly report its loading placeholder; wait for its content to settle.
  expect(f.arrange).not.toHaveBeenCalled()
  await act(async () => { await vi.advanceTimersByTimeAsync(250) })
  const expected = treeLayout([
    { sessionId: 'A' as SessionId, parentId: null, width: 560, height: 320 },
    { sessionId: 'B' as SessionId, parentId: 'A' as SessionId, width: 560, height: 320 },
    { sessionId: 'C' as SessionId, parentId: 'B' as SessionId, width: 560, height: 320 },
  ])
  expect(f.arrange).toHaveBeenCalledExactlyOnceWith('motion-canvas', expected)

  // Receiving the arranged document must not schedule another write.
  const positions = new Map(expected.map(point => [point.sessionId, point]))
  act(() => f.publish(f.canvas().nodes.map(node => ({ ...node, ...positions.get(node.sessionId) }))))
  await act(async () => { await vi.advanceTimersByTimeAsync(250) })
  expect(f.arrange).toHaveBeenCalledTimes(1)
})

it('keeps a previously saved layout when the canvas is only opened, not generated into', () => {
  const f = fixture([node('A', null, 640, 420), node('B', 'A', 1280, 420)])
  expect(f.arrange).not.toHaveBeenCalled()
  act(() => f.publish(f.canvas().nodes.map(node => ({ ...node, x: node.x + 1 }))))
  expect(f.arrange).not.toHaveBeenCalled()
})

it('glides on programmatic navigation and tracks gestures exactly', () => {
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  const f = fixture([node('A', null, 100, 80), node('B', 'A', 740, 80)])
  const world = f.world
  expect(world.dataset.canvasMotion).toBe('instant')

  fireEvent.click(screen.getByRole('button', { name: 'Focus B' }))
  expect(world.dataset.canvasMotion).toBe('smooth')
  const focused = world.style.transform
  expect(focused).not.toBe('translate(0px, 0px) scale(1)')

  act(() => f.navigation.pan(140, -80))
  expect(world.dataset.canvasMotion).toBe('instant')
  act(() => f.navigation.zoom(1.2, { x: 300, y: 200 }))
  expect(world.dataset.canvasMotion).toBe('instant')

  fireEvent.click(screen.getByRole('button', { name: 'fitMap' }))
  expect(world.dataset.canvasMotion).toBe('smooth')
})

it('suspends node and connector animation only while a card is dragged', () => {
  const f = fixture([node('A', null, 100, 80), node('B', 'A', 740, 80)])
  const id = 'A' as SessionId
  expect(f.world.hasAttribute('data-canvas-instant')).toBe(false)
  act(() => f.owners.get(id)!.onMove(id, { x: 320, y: 240 }))
  expect(f.world.hasAttribute('data-canvas-instant')).toBe(true)
  expect(f.container.querySelector<HTMLElement>('[data-canvas-session="A"]')?.style.left).toBe('320px')
  act(() => f.owners.get(id)!.onMove(id, null))
  expect(f.world.hasAttribute('data-canvas-instant')).toBe(false)
})

it('glides to a generated node only after its reflow has landed', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  const initial = [node('A', null, 64, 64), node('B', 'A', 704, 64)]
  const f = fixture(initial)
  const created = node('C', 'A', 704, 764)
  let settle!: () => void
  const arrangement = new Promise<void>((resolve) => { settle = resolve })
  f.arrange.mockImplementationOnce(() => arrangement)

  act(() => f.publish([...initial, created], { viewportTarget: { sessionId: created.sessionId, request: 1 } }))
  await act(async () => { await vi.advanceTimersByTimeAsync(250) })
  expect(f.arrange).toHaveBeenCalledTimes(1)
  // The reflow is still in flight, so the camera must not center the temporary position yet.
  expect(f.world.style.transform).toBe('translate(0px, 0px) scale(1)')
  // A late size update while the write is in flight must not release the camera early either.
  act(() => f.publish([...initial, { ...created, collapsed: true }]))
  expect(f.world.style.transform).toBe('translate(0px, 0px) scale(1)')

  const final = treeLayout([
    { sessionId: 'A' as SessionId, parentId: null, width: 560, height: 320 },
    { sessionId: 'B' as SessionId, parentId: 'A' as SessionId, width: 560, height: 320 },
    { sessionId: 'C' as SessionId, parentId: 'A' as SessionId, width: 560, height: 320 },
  ])
  const placements = new Map(final.map(point => [point.sessionId, point]))
  act(() => f.publish([...initial, created].map(value => ({ ...value, ...placements.get(value.sessionId) }))))
  await act(async () => { settle() })

  expect(f.world.dataset.canvasMotion).toBe('smooth')
  const target = final.find(point => point.sessionId === created.sessionId)!
  expect(f.world.style.transform).toBe(`translate(${320 - 704}px, ${240 - Math.round(target.y * 100) / 100}px) scale(1)`)
})
