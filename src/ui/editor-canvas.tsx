import { EditByText, Review } from './editor-review'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  type Node,
  type NodeProps,
  type OnNodesChange,
  type ReactFlowInstance,
  type XYPosition,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  CheckCheck,
  CircleCheck,
  Cloud,
  CloudOff,
  Copy,
  GitFork,
  History,
  Keyboard,
  Map as MapIcon,
  Play,
  Plus,
  Redo2,
  Save,
  Search,
  Trash2,
  Undo2,
  WandSparkles,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge, Button, ChannelIcon, ErrorBox, Modal, useApp } from './kit'
import {
  graphWarnings,
  kinds,
  ports,
  validateGraph,
  type Block,
  type Graph,
  type Kind,
} from '../shared/graph'
import { BlockIcon, canEdit, info, portName, Status, summary, title } from './editor-parts'
import {
  addBlock,
  arrange,
  connect,
  destination,
  entry,
  paste,
  selection,
  without,
  type Flow,
  type Origin,
} from './editor-state'
import { useDraft } from './editor-store'
import { Inspector } from './editor-inspector'
import { Runs, Simulator, Versions } from './editor-debug'

type CanvasNode = Node<
  {
    node: Block
    index: number
    errors: string[]
    openPorts: string[]
    add: (origin: Origin) => void
  },
  'block'
>
type Tool = 'inspect' | 'palette' | 'find' | 'issues' | 'simulate'
type Dialog = 'edit' | 'versions' | 'runs' | 'publish' | 'shortcuts' | 'reload'
const toolTitles: Record<Tool, string> = {
  inspect: 'Step settings',
  palette: 'Add a step',
  find: 'Find a step',
  issues: 'Review draft',
  simulate: 'Simulator',
}
const fitOptions = { padding: 0.18, maxZoom: 1.05 }
const edgeOptions = {
  type: 'default',
  markerEnd: { type: MarkerType.ArrowClosed, width: 15, height: 15, color: '#8f99b0' },
  interactionWidth: 22,
}
const dragType = 'application/x-ownvero-block'

function WorkflowBlock({ data, isConnectable }: NodeProps<CanvasNode>) {
  const { node: n, index, errors, add, openPorts } = data
  const outputs = ports(n)
  const choices: string[] = n.data.quickReplies || n.data.buttons || []
  return (
    <div className={'ed-block ed-' + info[n.type][2] + (errors.length ? ' ed-bad' : '')}>
      {n.type !== 'trigger' && <Handle type="target" position={Position.Top} isConnectable={isConnectable} />}
      <div className="ed-block-head">
        <BlockIcon kind={n.type} />
        <strong>{title(n)}</strong>
        {n.type === 'trigger' &&
          n.data.channel &&
          [
            'instagram',
            'messenger',
            'webchat',
            'sms',
            'email',
            'telegram',
            'whatsapp',
            'line',
            'viber',
          ].includes(n.data.channel) && <ChannelIcon channel={n.data.channel} size={17} />}
        {errors.length ? (
          <span title={errors.join('\n')}>
            <AlertCircle size={17} />
          </span>
        ) : (
          <small>{String(index + 1).padStart(2, '0')}</small>
        )}
      </div>
      <div className="ed-block-text">{summary(n)}</div>
      {choices.length > 0 && (
        <div className="ed-chips">
          {choices.slice(0, 2).map((label, i) => (
            <span key={i}>{label}</span>
          ))}
          {choices.length > 2 && <small>+{choices.length - 2}</small>}
        </div>
      )}
      {outputs.length === 2 && (
        <div className="ed-ports">
          {outputs.map((port) => (
            <span key={port}>{portName(port, n)}</span>
          ))}
        </div>
      )}
      {outputs.map((port, i) => {
        const left = ((i + 0.5) / outputs.length) * 100 + '%'
        const free = openPorts.includes(port)
        return (
          <div key={port}>
            <Handle
              type="source"
              id={port}
              position={Position.Bottom}
              style={{ left }}
              isConnectable={isConnectable}
              title={portName(port, n)}
            />
            {free && isConnectable && (
              <button
                type="button"
                style={{ left }}
                className="ed-next nodrag nopan"
                title="Add a connected step"
                aria-label={'Add step after ' + title(n) + ' · ' + portName(port, n)}
                onClick={(e) => {
                  e.stopPropagation()
                  add({ id: n.id, port })
                }}
              >
                <Plus size={14} />
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
const nodeTypes = { block: WorkflowBlock }
const shortcuts = [
  ['Undo', 'Ctrl / ⌘ Z'],
  ['Redo', 'Ctrl / ⌘ Shift Z'],
  ['Save draft', 'Ctrl / ⌘ S'],
  ['Find a step', 'Ctrl / ⌘ F'],
  ['Add a step', 'A'],
  ['Select several', 'Shift + drag'],
  ['Copy selection', 'Ctrl / ⌘ C'],
  ['Paste steps', 'Ctrl / ⌘ V'],
  ['Duplicate', 'Ctrl / ⌘ D'],
  ['Delete selection', 'Delete'],
  ['Close panel', 'Esc'],
]
function Palette({ add, origin, clear }: { add: (k: Kind) => void; origin?: Origin; clear: () => void }) {
  const [query, setQuery] = useState('')
  const options = kinds.filter(
    (k) =>
      k !== 'trigger' && (info[k][0] + ' ' + info[k][3]).toLowerCase().includes(query.trim().toLowerCase())
  )
  return (
    <>
      <small className="muted">
        {origin ? 'Choose a step for this path.' : 'Drag onto the canvas or click to add at the center.'}
      </small>
      {origin && (
        <Button variant="ghost" size="sm" onClick={clear}>
          Add without connecting
        </Button>
      )}
      <label className="ed-search">
        <Search size={15} />
        <input
          type="search"
          placeholder="Search step types"
          aria-label="Search step types"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div>
        {options.map((k) => (
          <button
            className="ed-step ed-palette"
            draggable
            key={k}
            onDragStart={(e) => {
              e.dataTransfer.setData(dragType, k)
              e.dataTransfer.effectAllowed = 'copy'
            }}
            onClick={() => add(k)}
          >
            <BlockIcon kind={k} />
            <span>
              <strong>{info[k][0]}</strong>
              <small>{info[k][3]}</small>
            </span>
            <Plus size={15} />
          </button>
        ))}
        {!options.length && <p className="muted">No matching steps</p>}
      </div>
    </>
  )
}
function FindStep({ graph, focus }: { graph: Graph; focus: (id: string) => void }) {
  const [query, setQuery] = useState('')
  const result = graph.nodes.filter((n) =>
    [title(n), summary(n), n.type, n.id].join(' ').toLowerCase().includes(query.trim().toLowerCase())
  )
  return (
    <>
      <label className="ed-search">
        <Search size={15} />
        <input
          type="search"
          aria-label="Find a step"
          placeholder="Name, content or ID"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div>
        {result.map((n) => (
          <button className="ed-step" key={n.id} onClick={() => focus(n.id)}>
            <BlockIcon kind={n.type} />
            <span>
              <strong>{title(n)}</strong>
              <small>{summary(n)}</small>
            </span>
          </button>
        ))}
        {!result.length && <p className="muted">No matching steps</p>}
      </div>
    </>
  )
}

export function Studio({ initial }: { initial: Flow }) {
  const { user, go, workspace } = useApp()
  const {
    flow,
    history,
    graph,
    name,
    dirty,
    saving,
    busy,
    error,
    conflict,
    flush,
    leave,
    loadLatest,
    change,
    edit,
    move,
    publish,
    saveCopy,
  } = useDraft(initial)
  const allowed = canEdit(user.role)
  const editable = allowed && !busy
  const canvas = useRef<HTMLDivElement>(null)
  const api = useRef<ReactFlowInstance<CanvasNode> | null>(null)
  const clipboard = useRef<Graph>({ nodes: [], edges: [] })
  const [selected, setSelected] = useState<string[]>([])
  const [edgeIds, setEdgeIds] = useState<string[]>([])
  const [measurements, setMeasurements] = useState<Record<string, { width: number; height: number }>>({})
  const [dialog, setDialog] = useState<Dialog>()
  const [panel, setPanel] = useState<Tool>()
  const [origin, setOrigin] = useState<Origin>()
  const [map, setMap] = useState(true)
  const issues = useMemo(() => validateGraph(graph), [graph])
  const warnings = useMemo(() => graphWarnings(graph), [graph])
  const active = selected.length === 1 ? graph.nodes.find((n) => n.id === selected[0]) : undefined
  const tool = panel === 'inspect' && !active ? undefined : panel
  const openPalette = useCallback((from?: Origin) => {
    setOrigin(from)
    setPanel('palette')
  }, [])
  const mouseGroup = useRef(0)
  // Keep the same portion of the canvas centered when the inspector opens,
  // the app sidebar folds, or the screen switches orientation.
  useEffect(() => {
    const element = canvas.current
    if (!element) return
    let previous = element.clientWidth
    const observer = new ResizeObserver(() => {
      const width = element.clientWidth
      if (api.current && width !== previous) {
        const view = api.current.getViewport()
        void api.current.setViewport({ ...view, x: view.x + (width - previous) / 2 })
      }
      previous = width
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const nodes = useMemo<CanvasNode[]>(
    () =>
      graph.nodes.map((node, index) => ({
        id: node.id,
        type: 'block',
        position: node.position,
        measured: measurements[node.id],
        selected: selected.includes(node.id),
        deletable: false,
        ariaLabel: 'Step ' + (index + 1) + ', ' + title(node) + ', ' + summary(node),
        data: {
          node,
          index,
          errors: issues.filter((i) => i.nodeId === node.id).map((i) => i.message),
          add: openPalette,
          openPorts: ports(node).filter((port) => !destination(graph, { id: node.id, port })),
        },
      })),
    [graph, measurements, selected, issues, openPalette]
  )
  const edges = useMemo(
    () =>
      graph.edges.map((e) => ({
        ...e,
        sourceHandle: e.sourceHandle || 'next',
        selected: edgeIds.includes(e.id),
        deletable: false,
        style: {
          stroke: edgeIds.includes(e.id) ? 'var(--primary)' : '#8f99b0',
          strokeWidth: edgeIds.includes(e.id) ? 3 : 1.7,
        },
      })),
    [graph.edges, edgeIds]
  )

  const handleNodes: OnNodesChange<CanvasNode> = (changes) => {
    const dimensions = changes.getByType('dimensions')
    if (dimensions.length)
      setMeasurements((previous) => {
        const next = { ...previous }
        for (const x of dimensions) if (x.dimensions) next[x.id] = x.dimensions
        return next
      })
    const selectionChanges = changes.getByType('select')
    if (selectionChanges.length)
      setSelected((prev) => {
        const next = new Set(prev)
        for (const s of selectionChanges) s.selected ? next.add(s.id) : next.delete(s.id)
        return [...next]
      })
    const positions = changes.getByType('position')
    if (positions.length && editable) {
      const byId = new Map(positions.map((p) => [p.id, p.position]))
      edit(
        (g) => ({
          ...g,
          nodes: g.nodes.map((n) => (byId.get(n.id) ? { ...n, position: byId.get(n.id)! } : n)),
        }),
        'drag-' + mouseGroup.current
      )
    }
  }
  function focus(id: string, inspect = true) {
    const n = history.current.draft.nodes.find((o) => o.id === id)
    if (!n) return
    setSelected([id])
    setEdgeIds([])
    if (inspect) setPanel('inspect')
    requestAnimationFrame(() =>
      api.current?.setCenter(n.position.x + 130, n.position.y + 60, { zoom: 1, duration: 200 })
    )
  }
  function fit() {
    requestAnimationFrame(() => api.current?.fitView({ ...fitOptions, duration: 250 }))
  }
  function start(instance: ReactFlowInstance<CanvasNode>) {
    api.current = instance
    const first = entry(graph)
    const box = canvas.current?.getBoundingClientRect()
    if (first && box && graph.nodes.length > 3) {
      const zoom = Math.max(0.77, Math.min(1, (box.height - 82) / (box.width < 685 ? 520 : 660)))
      void instance.setViewport({
        x: box.width / 2 - (first.position.x + 130) * zoom,
        y: 68 - first.position.y * zoom,
        zoom,
      })
    }
  }
  function clear() {
    setSelected([])
    setEdgeIds([])
    setPanel(undefined)
    setOrigin(undefined)
  }
  function remove(ids = selected, connections = edgeIds) {
    edit((g) => without(g, ids, connections))
    clear()
  }
  function duplicate(fragment: Graph) {
    if (!fragment.nodes.length) {
      toast.info('Select a step other than the trigger to copy it.')
      return
    }
    if (graph.nodes.length + fragment.nodes.length > 250) {
      toast.error('This draft would exceed 250 steps.')
      return
    }
    const result = paste(history.current.draft, fragment)
    edit(() => result.graph)
    setEdgeIds([])
    setSelected(result.ids)
    if (result.ids.length === 1) focus(result.ids[0])
    else setPanel(undefined)
  }
  function link(from: Origin, id: string) {
    edit((g) => connect(g, from, id))
  }
  function insert(kind: Kind, point?: XYPosition) {
    if (!editable || kind === 'trigger' || !kinds.includes(kind)) return
    if (graph.nodes.length >= 250) {
      toast.error('A draft can contain up to 250 steps.')
      return
    }
    const start = origin && graph.nodes.find((n) => n.id === origin.id)
    const box = canvas.current?.getBoundingClientRect()
    const view = api.current
    if (!box || !view) return
    const position = view.screenToFlowPosition(
      point || { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    )
    position.x -= 130
    position.y -= 55
    if (start && origin && !point) {
      const sources = ports(start)
      position.x = start.position.x + (sources.indexOf(origin.port) - (sources.length - 1) * 0.5) * 330
      position.y = start.position.y + 181
    }
    if (!point)
      while (
        graph.nodes.some(
          (n) => Math.abs(n.position.x - position.x) < 270 && Math.abs(n.position.y - position.y) < 170
        )
      )
        position.x += 310
    const next = addBlock(graph, kind, position, origin)
    edit(() => next.graph)
    setOrigin(undefined)
    focus(next.node.id)
  }
  async function reload() {
    if (await loadLatest()) {
      clear()
      setMeasurements({})
      setDialog(undefined)
      fit()
    }
  }
  function navigate(direction: 'undo' | 'redo') {
    move(direction)
    if (tool === 'inspect' && !history.current.draft.nodes.some((n) => n.id === selected[0])) clear()
  }
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (dialog || busy || e.isComposing || e.defaultPrevented) return
      const el = e.target as HTMLElement
      if (el.closest?.('[role=dialog]')) return
      const key = e.key.toLowerCase(),
        mod = e.ctrlKey || e.metaKey
      if (mod && key === 's') {
        e.preventDefault()
        if (editable) void flush()
        return
      }
      if (el.isContentEditable || el.closest?.('textarea,input,select')) return
      if (mod && key === 'f') {
        e.preventDefault()
        setPanel('find')
        return
      }
      if (key === 'escape') {
        clear()
        return
      }
      if (key === 'enter' && active && el.classList?.contains('react-flow__node')) {
        setPanel('inspect')
        return
      }
      if (!editable) return
      if (mod && ['z', 'y'].includes(key)) {
        e.preventDefault()
        navigate(key === 'y' || e.shiftKey ? 'redo' : 'undo')
      }
      if (mod && ['c', 'd'].includes(key) && selected.length) {
        if (key === 'c' && window.getSelection()?.toString()) return
        e.preventDefault()
        const fragment = selection(graph, selected)
        if (key === 'd') duplicate(fragment)
        else if (fragment.nodes.length) {
          clipboard.current = fragment
          toast.success('Copied ' + fragment.nodes.length + ' steps')
        } else toast.info('Choose a step other than the trigger.')
      }
      if (mod && key === 'v' && clipboard.current.nodes.length) {
        e.preventDefault()
        duplicate(clipboard.current)
      }
      if ((key === 'delete' || key === 'backspace') && (selected.length || edgeIds.length)) {
        e.preventDefault()
        remove()
      }
      if (!mod && !e.altKey && key === 'a') openPalette()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })
  const canRemove =
    !!edgeIds.length || graph.nodes.some((n) => n.type !== 'trigger' && selected.includes(n.id))
  return (
    <div className="ed-studio card">
      <h1 className="ed-sr">{name || 'Automation'} · Draft editor</h1>
      <div className="ed-header">
        <Button
          variant="ghost"
          size="icon"
          aria-label="All automations"
          title="All automations"
          disabled={busy}
          onClick={async () => {
            if (await leave()) go('automations')
          }}
        >
          <ArrowLeft size={18} />
        </Button>
        <input
          className="ed-name"
          aria-label="Automation name"
          value={name}
          maxLength={120}
          disabled={!editable}
          onChange={(e) => change({ name: e.target.value }, 'name')}
        />
        <Status status={flow.status} />
        {editable && (
          <Button
            variant="ghost"
            size="sm"
            aria-label="Save draft"
            title="Save draft (Ctrl or ⌘ S)"
            disabled={conflict}
            onClick={() => flush()}
          >
            {error ? <CloudOff size={16} /> : dirty ? <Save size={15} /> : <Cloud size={16} />}
            <span className="ed-sync" aria-live="polite">
              {conflict ? 'Out of date' : error ? 'Unsaved' : saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}
            </span>
          </Button>
        )}
        <span className="ed-spacer" />
        <Button
          variant="ghost"
          size="icon"
          aria-label="Version history"
          title="Version history"
          onClick={() => setDialog('versions')}
        >
          <History size={17} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Execution history"
          title="Execution history"
          onClick={() => setDialog('runs')}
        >
          <Activity size={17} />
        </Button>
        <Button variant="outline" size="sm" onClick={() => setPanel('simulate')}>
          <Play size={14} />
          Test
        </Button>
        {allowed && (
          <Button
            size="sm"
            disabled={busy || conflict}
            onClick={() => (issues.length ? setPanel('issues') : setDialog('publish'))}
          >
            Publish
          </Button>
        )}
      </div>
      {error && (
        <div className="ed-warning ed-save-warning" role="alert">
          <span>
            {error} {dirty && 'Your changes are still in this tab.'}
          </span>
          {conflict ? (
            <Button
              size="sm"
              variant="outline"
              disabled={busy || saving}
              onClick={() => (dirty ? setDialog('reload') : reload())}
            >
              Load latest
            </Button>
          ) : (
            <Button size="sm" variant="outline" disabled={busy || saving} onClick={flush}>
              Retry save
            </Button>
          )}
          {allowed && dirty && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy || saving}
              onClick={async () => {
                const id = await saveCopy()
                if (id) go('automations', id)
              }}
            >
              <Copy size={14} />
              Save a copy
            </Button>
          )}
        </div>
      )}
      {dialog === 'reload' && (
        <Modal
          open
          title="Discard unsaved changes?"
          onClose={() => {
            if (!busy) setDialog(undefined)
          }}
        >
          <div className="stack">
            <p>
              Loading the latest draft removes your local edits and undo history. To keep both drafts, cancel
              and choose Save a copy.
            </p>
            <div className="ed-end row">
              <Button variant="ghost" disabled={busy} onClick={() => setDialog(undefined)}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={busy || saving} onClick={reload}>
                Discard and load latest
              </Button>
            </div>
          </div>
        </Modal>
      )}
      <div className="ed-work">
        <div
          className="ed-map"
          ref={canvas}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(dragType)) {
              e.preventDefault()
              e.dataTransfer.dropEffect = 'copy'
            }
          }}
          onDrop={(e) => {
            const type = e.dataTransfer.getData(dragType) as Kind
            if (kinds.includes(type)) {
              e.preventDefault()
              insert(type, { x: e.clientX, y: e.clientY })
            }
          }}
        >
          <div className="ed-toolbar">
            {editable && (
              <Button size="sm" onClick={() => openPalette()}>
                <Plus size={15} />
                Add step
              </Button>
            )}
            {editable && (
              <Button
                variant="outline"
                size="sm"
                disabled={conflict}
                title="Describe changes"
                aria-label="Describe changes"
                onClick={() => setDialog('edit')}
              >
                <WandSparkles size={15} />
                <span className="ed-edit-name">Describe changes</span>
              </Button>
            )}
            <div className="ed-tools">
              {editable && (
                <>
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={!history.undo.length}
                    title="Undo"
                    aria-label="Undo"
                    onClick={() => navigate('undo')}
                  >
                    <Undo2 size={16} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={!history.redo.length}
                    title="Redo"
                    aria-label="Redo"
                    onClick={() => navigate('redo')}
                  >
                    <Redo2 size={16} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    title="Arrange steps"
                    aria-label="Arrange steps"
                    onClick={() => {
                      edit(arrange)
                      fit()
                    }}
                  >
                    <GitFork size={16} />
                  </Button>
                </>
              )}
              <Button
                variant="ghost"
                size="icon"
                title="Find a step"
                aria-label="Find a step"
                onClick={() => setPanel('find')}
              >
                <Search size={16} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                title="Show or hide minimap"
                aria-label="Toggle minimap"
                aria-pressed={map}
                onClick={() => setMap((s) => !s)}
              >
                <MapIcon size={16} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                title="Keyboard shortcuts"
                aria-label="Keyboard shortcuts"
                onClick={() => setDialog('shortcuts')}
              >
                <Keyboard size={16} />
              </Button>
              {editable && canRemove && (
                <Button
                  variant="ghost"
                  size="icon"
                  title="Delete selection"
                  aria-label="Delete selection"
                  onClick={() => remove()}
                >
                  <Trash2 size={16} />
                </Button>
              )}
            </div>
            <button
              className={'ed-check' + (issues.length ? ' ed-bad' : '')}
              onClick={() => setPanel('issues')}
              aria-label="Review draft"
            >
              {issues.length ? (
                <>
                  <AlertCircle size={15} />
                  {issues.length}
                  <span> {issues.length === 1 ? 'issue' : 'issues'}</span>
                </>
              ) : (
                <>
                  <CircleCheck size={15} />
                  <span>Valid</span>
                </>
              )}
            </button>
          </div>
          <ReactFlow<CanvasNode>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onInit={start}
            onNodesChange={handleNodes}
            nodesDraggable={editable}
            nodesConnectable={editable}
            deleteKeyCode={null}
            minZoom={0.15}
            maxZoom={2}
            fitView={graph.nodes.length <= 3}
            fitViewOptions={fitOptions}
            defaultEdgeOptions={edgeOptions}
            onEdgesChange={(changes) => {
              const selections = changes.getByType('select')
              if (selections.length)
                setEdgeIds((prev) => {
                  const next = new Set(prev)
                  for (const s of selections) s.selected ? next.add(s.id) : next.delete(s.id)
                  return [...next]
                })
            }}
            onConnect={(c) => {
              if (editable) link({ id: c.source, port: c.sourceHandle || 'next' }, c.target)
            }}
            onNodeDragStart={() => {
              mouseGroup.current++
            }}
            onNodeClick={(e, n) => {
              if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
                setSelected([n.id])
                setEdgeIds([])
                setPanel('inspect')
              }
            }}
            onPaneClick={() => {
              if (tool === 'inspect') setPanel(undefined)
            }}
            onEdgeClick={() => {
              if (tool === 'inspect') setPanel(undefined)
            }}
          >
            <Background variant={BackgroundVariant.Dots} size={1.2} gap={19} color="var(--ed-dots)" />
            <Controls orientation="horizontal" showInteractive={false} fitViewOptions={fitOptions} />
            {map && (
              <MiniMap<CanvasNode>
                width={132}
                height={88}
                pannable
                zoomable
                bgColor="var(--panel)"
                maskColor="rgba(130,142,176,.2)"
                maskStrokeColor="var(--primary)"
                nodeColor={(n) => (n.selected ? 'var(--primary)' : '#9aa5bd')}
              />
            )}
          </ReactFlow>
        </div>
        {tool && (
          <aside className="ed-panel" aria-label={toolTitles[tool]}>
            <div className="ed-panel-head row">
              <strong>{toolTitles[tool]}</strong>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close panel"
                onClick={() => setPanel(undefined)}
              >
                <X size={17} />
              </Button>
            </div>
            <div key={tool === 'inspect' ? active?.id : tool} className="ed-panel-body stack">
              {tool === 'palette' && (
                <Palette add={insert} origin={origin} clear={() => setOrigin(undefined)} />
              )}
              {tool === 'find' && <FindStep graph={graph} focus={focus} />}
              {tool === 'issues' && (
                <>
                  {!issues.length && (
                    <p className="row">
                      <CheckCheck size={17} />
                      Draft checks passed.
                    </p>
                  )}
                  <small className="muted">
                    Server checks run again at publish time. Channel policies apply before delivery.
                  </small>
                  {issues.map((issue, i) => {
                    const n = graph.nodes.find((n) => n.id === issue.nodeId)
                    return n ? (
                      <button key={i} className="ed-step" onClick={() => focus(n.id)}>
                        <BlockIcon kind={n.type} />
                        <span>
                          <strong>{title(n)}</strong>
                          <small>{issue.message}</small>
                        </span>
                      </button>
                    ) : (
                      <ErrorBox key={i} error={issue.message} />
                    )
                  })}
                  {warnings.length > 0 && (
                    <div className="stack" style={{ marginTop: 8 }}>
                      <small className="muted">
                        <strong>Warnings ({warnings.length})</strong> — non-blocking, review before
                        publishing.
                      </small>
                      {warnings.map((w, i) => {
                        const n = graph.nodes.find((n) => n.id === w.nodeId)
                        return n ? (
                          <button key={'w-' + i} className="ed-step" onClick={() => focus(n.id)}>
                            <BlockIcon kind={n.type} />
                            <span>
                              <strong>{title(n)}</strong>
                              <small>{w.message}</small>
                            </span>
                          </button>
                        ) : null
                      })}
                    </div>
                  )}
                </>
              )}
              {tool === 'simulate' && <Simulator graph={graph} focus={(id) => focus(id, false)} />}
              {tool === 'inspect' && active && (
                <Inspector
                  node={active}
                  graph={graph}
                  editable={editable}
                  flowId={flow.id}
                  errors={issues.filter((x) => x.nodeId === active.id).map((x) => x.message)}
                  patch={(patch) =>
                    edit(
                      (g) => ({
                        ...g,
                        nodes: g.nodes.map((n) =>
                          n.id === active.id
                            ? {
                                ...n,
                                data: Object.fromEntries(
                                  Object.entries({ ...n.data, ...patch }).filter(([, v]) => v !== undefined)
                                ),
                              }
                            : n
                        ),
                      }),
                      active.id + '-' + Object.keys(patch).join(',')
                    )
                  }
                  link={link}
                  add={openPalette}
                  remove={() => remove([active.id], [])}
                  duplicate={() => duplicate(selection(graph, [active.id]))}
                />
              )}
            </div>
          </aside>
        )}
      </div>
      {dialog === 'edit' && (
        <EditByText
          id={flow.id}
          graph={graph}
          close={() => setDialog(undefined)}
          disabled={busy || conflict || !allowed}
          apply={(draft) => {
            if (history.current.draft !== graph) return
            edit(() => draft)
            clear()
            setDialog(undefined)
            fit()
            toast.success('Draft updated. Use Undo to revert these changes.')
          }}
        />
      )}
      {dialog === 'versions' && (
        <Versions
          flow={flow}
          close={() => setDialog(undefined)}
          restore={(draft, restoredName) => {
            change({ draft, ...(restoredName ? { name: restoredName } : {}) })
            clear()
            fit()
            toast.success('Restored as a draft')
          }}
        />
      )}
      {dialog === 'runs' && <Runs flow={flow} close={() => setDialog(undefined)} />}
      {dialog === 'publish' && (
        <Modal
          open
          title="Publish automation?"
          onClose={() => {
            if (!busy) setDialog(undefined)
          }}
        >
          <div className="stack">
            <div className="row">
              <strong>{name}</strong>
              <Badge>{graph.nodes.length} steps</Badge>
            </div>
            <p>
              {workspace.demo
                ? 'This demo keeps messages local.'
                : 'Matching events may send messages and perform actions immediately.'}{' '}
              New runs will use version {flow.version + 1}. Existing runs keep their original version.{' '}
              {flow.status === 'paused' && 'Publishing also resumes runs paused by this automation.'}
            </p>
            {error && <ErrorBox error={error} />}
            <Review draft={graph} id={flow.id}>
              {(ready) => (
                <div className="ed-end row">
                  <Button variant="ghost" disabled={busy} onClick={() => setDialog(undefined)}>
                    Cancel
                  </Button>
                  <Button
                    disabled={!ready || busy || conflict}
                    onClick={async () => {
                      if (await publish()) setDialog(undefined)
                    }}
                  >
                    {busy ? 'Publishing…' : 'Publish version'}
                  </Button>
                </div>
              )}
            </Review>
          </div>
        </Modal>
      )}
      {dialog === 'shortcuts' && (
        <Modal open title="Keyboard shortcuts" onClose={() => setDialog(undefined)}>
          <div className="stack">
            {shortcuts.map(([label, key]) => (
              <div className="ed-between row" key={label}>
                <span>{label}</span>
                <kbd>{key}</kbd>
              </div>
            ))}
            <small className="muted">
              Use the Find panel to open any step. Connect steps by choosing an output in Step settings or
              drag between the dots on the canvas.
            </small>
          </div>
        </Modal>
      )}
    </div>
  )
}
