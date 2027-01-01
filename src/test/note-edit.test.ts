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
  // Shift with its key is the app's, to double the loop.
  t.is(editor.press({ char: '7', shift: true }), 'other')
  t.true(editor.active)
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

test('Shift with the arrows picks more, and lets go on the way back', (t) => {
  const { editor, say } = editing([note(60, 0), note(64, 1), note(67, 2)])
  editor.toggle()
  t.is(say('right', true), '2 of 3 notes: 60 to 64, from bar 1 beat 1')
  t.is(say('right', true), 'All 3 notes: 60 to 67, from bar 1 beat 1')
  t.is(say('right', true), 'All 3 notes: 60 to 67, from bar 1 beat 1')
  say('left', true)
  t.deepEqual(
    editor.pickedNotes.map(({ midi }) => midi),
    [60, 64]
  )
  t.true(editor.isPicked({ midi: 60, tick: 0, length: 48 }))
  t.false(editor.isPicked({ midi: 67, tick: 2 * PPQ, length: 48 }))
  const drawn = editor.markPicked([note(60, 0), note(64, 1), note(67, 2)])
  t.deepEqual(
    drawn.map((each) => each.picked === true),
    [true, true, false]
  )
  t.true(say('right')!.startsWith('Note 3 of 3: 67'), 'one again')
  t.is(editor.pickedNotes.length, 1)
})

test('all the notes are transposed together, or not at all', (t) => {
  const { editor, say, all } = editing([note(60, 0), note(100, 1)])
  editor.toggle()
  t.is(say('tab'), 'All 2 notes: 60 to 100, from bar 1 beat 1')
  t.is(say('up', true), "100 can't go higher than that")
  say('up')
  t.deepEqual(
    all().map(([midi]) => midi),
    [61, 101]
  )
  t.is(say('u'), 'Put back 2 notes', 'in one go')
  t.deepEqual(
    all().map(([midi]) => midi),
    [60, 100]
  )
  t.is(editor.pickedNotes.length, 2, 'still picked')
  say('y')
  t.deepEqual(
    all().map(([midi]) => midi),
    [61, 101]
  )
  t.true(say('tab')!.startsWith('Note 1 of 2'))
})

test('several notes move as far as the first, and keep their timing', (t) => {
  const { editor, say, all } = editing([note(60, 0.1), note(64, 3.9)])
  editor.toggle()
  say('tab')
  say('.')
  t.deepEqual(
    all().map(([midi, tick]) => [midi, Math.round(tick!)]),
    [
      [64, 5],
      [60, 24],
    ]
  )
})

test('loudness changes in steps and stops at the ends', (t) => {
  const { editor, looper, say } = editing([note(60, 0), note(64, 1)])
  editor.toggle()
  t.is(say(']', true), '60: loudness 71%')
  t.is(looper.editableNotes()[0]!.velocity, 90)
  t.is(looper.editableNotes()[1]!.velocity, 80)
  for (let press = 0; press < 4; press++) {
    say('}')
  }

  t.is(looper.editableNotes()[0]!.velocity, 127)
  t.is(say('}'), 'That is as loud as it goes')
  say('u')
  t.is(looper.editableNotes()[0]!.velocity, 120)
})

test('a copy goes after the notes, is picked, and plays', (t) => {
  const { engine, editor, looper, say, all } = editing(
    [note(60, 0), note(64, 0.5)],
    [note(67, 0)]
  )
  editor.toggle()
  say('tab')
  t.is(say('i'), 'Copied. 3 of 6 notes: 60 to 67, from bar 1 beat 2')
  t.deepEqual(all(), [
    [60, 0, 48],
    [67, 0, 48],
    [64, 48, 48],
    [60, 96, 48],
    [67, 96, 48],
    [64, 144, 48],
  ])
  t.is(looper.layerCount, 2, 'on the layers they came from')
  looper.play()
  engine.advanceTo(engine.frame + 96 + 4 * PPQ * 100)
  t.is(engine.notesFor(60).length, 2)
  t.is(say('u'), 'Took back 3 notes')
  t.is(all().length, 3)
  say('y')
  t.is(all().length, 6)
})

test('there is no room for a copy of what fills the loop', (t) => {
  const { editor, say, all } = editing([note(60, 0), note(64, 3.5)])
  editor.toggle()
  say('tab')
  t.true(say('i')!.startsWith('They fill the loop'))
  t.is(all().length, 2)
})

test('several notes go together, with their layers, and come back', (t) => {
  const { editor, say, all, looper } = editing(
    [note(60, 0), note(62, 1)],
    [note(64, 2)]
  )
  const before = all()
  editor.toggle()
  say('tab')
  t.is(say('delete'), 'Removed 3 notes, all there were. U brings them back')
  t.is(looper.layerCount, 0)
  t.is(say('u'), 'Brought back 3 notes')
  t.deepEqual(all(), before)
  t.is(looper.layerCount, 2)
  say('y')
  t.is(looper.layerCount, 0)
})
