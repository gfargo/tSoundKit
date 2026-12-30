import test from 'ava'
import { BAR_TICKS, Looper, PPQ, type LoopNote } from '../looper.js'
import { NoteEditor } from '../note-edit.js'
import { FakeEngine } from './loop-helpers.js'

const note = (midi: number, beat: number, length = 48) => ({
  midi,
  tick: beat * PPQ,
  length,
  velocity: 80,
})

const editing = (...layers: Array<Array<ReturnType<typeof note>>>) => {
  const engine = new FakeEngine()
  const looper = new Looper(engine, { tempo: 60, loops: 2 })
  looper.open({
    tempo: 60,
    quantize: 'off',
    click: false,
    loopTicks: BAR_TICKS,
    layers,
  })
  const heard: number[] = []
  const editor = new NoteEditor(looper, {
    lowest: 21,
    highest: 108,
    label: String,
    hear(each: Readonly<LoopNote>) {
      heard.push(each.midi)
    },
  })
  const all = () =>
    looper.editableNotes().map(({ midi, tick, length }) => [midi, tick, length])
  const say = (name: string, shift = false) => {
    const result = editor.press({ name, shift })
    return result === 'other' ? result : result.say
  }

  return { engine, looper, editor, heard, all, say }
}

test('notes are picked in the order they play, over every layer', (t) => {
  const { editor, say, heard } = editing(
    [note(60, 0), note(64, 2)],
    [note(62, 1.5)]
  )
  t.is(say('left'), 'other', 'before it is on')
  t.is(editor.toggle(), 'Note 1 of 3: 60 at bar 1 beat 1, 0.5 beats long')
  t.is(say('right'), 'Note 2 of 3: 62 at bar 1 beat 2.5, 0.5 beats long')
  say('left')
  t.true(say('left')!.startsWith('Note 3 of 3: 64'))
  t.deepEqual(heard, [62, 60, 64])
  t.true(editor.isPicked({ midi: 64, tick: 2 * PPQ, length: 48 }))
  t.is(say('escape'), 'Done editing')
  t.is(editor.picked, undefined)
})

test('pitch, place and length change, and each change can be undone', (t) => {
  const { editor, say, all } = editing([note(60, 0.1)])
  editor.toggle()
  say('up')
  say('up', true)
  say('.')
  say(']')
  t.deepEqual(all(), [[73, 24, 72]])
  say('u')
  say('u')
  t.deepEqual(
    all().map(([midi, tick]) => [midi, Math.round(tick!)]),
    [[73, 10]]
  )
  say('u')
  say('u')
  t.is(all()[0]![0], 60)
  t.is(say('u'), 'Took back 60', 'then the notes themselves')
  say('y')
  say('y')
  t.is(all()[0]![0], 61)
})

test('earlier from the start goes to the end of the loop', (t) => {
  const { editor, say, all } = editing([note(60, 0)])
  editor.toggle()
  say(',')
  t.deepEqual(all(), [[60, BAR_TICKS - 24, 48]])
  say('[')
  t.true(say('[')!.startsWith('It is as short'))
  t.is(all()[0]![2], 24)
})

test('a note is taken out wherever it is, even the last, and comes back', (t) => {
  const { editor, say, all, looper } = editing(
    [note(60, 0), note(64, 2)],
    [note(62, 1)]
  )
  editor.toggle()
  say('right')
  t.is(say('backspace'), 'Removed 62, 2 notes left. U brings it back')
  t.is(looper.layerCount, 1)
  t.is(editor.picked?.midi, 64, 'the next one is picked')
  say('delete')
  t.is(say('delete'), 'Removed 60, the last note. U brings it back')
  t.is(looper.layerCount, 0)
  t.true(looper.hasLoop)
  say('u')
  say('u')
  t.true(say('u')!.startsWith('Brought back: Note 2 of 3: 62'))
  t.deepEqual(
    all().map(([midi]) => midi),
    [60, 62, 64]
  )
  t.is(looper.layerCount, 2)
  say('y')
  t.deepEqual(
    all().map(([midi]) => midi),
    [60, 64]
  )
})

test('edits are heard on the next pass, and kept', (t) => {
  const { engine, looper, editor, say } = editing([note(60, 1)])
  editor.toggle()
  say('up')
  looper.play()
  const start = engine.frame + 96
  engine.advanceTo(start + 4 * PPQ * 100)
  t.is(engine.notesFor(60).length, 0)
  t.is(engine.notesFor(61).length, 1)
  t.is(looper.kept()?.layers[0]?.[0]?.midi, 61)
  say('delete')
  engine.advanceTo(start + 8 * PPQ * 100)
  t.is(engine.notesFor(61).length, 1)
})

test('there is nothing to edit in an empty loop or while recording', (t) => {
  const engine = new FakeEngine()
  const looper = new Looper(engine, { tempo: 60 })
  const editor = new NoteEditor(looper, {
    lowest: 0,
    highest: 127,
    label: String,
  })
  t.is(editor.toggle(), 'There are no notes to edit yet')
  t.false(editor.active)
  const { looper: full, editor: other } = editing([note(60, 0)])
  full.record()
  t.is(other.toggle(), 'Finish recording first, then edit the notes')
})
