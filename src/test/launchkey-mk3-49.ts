/**
What a real Launchkey MK3 49 sent on its MIDI port, listened to on a Mac on
2026-12-28, for each control that was tried, in the order they were. The
buttons under the faders were pressed too and sent nothing. Of each control only the first message is kept, and of keys, pads
and buttons the one for letting go too. The numbers are hexadecimal.
*/
const RECORDED = [
  // Keys, the lowest and the highest.
  '90 24 28, 90 24 00, 90 54 14, 90 54 00',
  // Pads, along the bottom and then the top, with their pressure.
  '99 24 30, a9 24 02, 99 24 00, 99 25 35, a9 25 04, 99 25 00, 99 26 2b, a9 26 07, 99 26 00, 99 27 34, a9 27 09, 99 27 00, 99 2c 2d, a9 2c 06, 99 2c 00, 99 2d 34, a9 2d 01, 99 2d 00, 99 2e 17, a9 2e 03, 99 2e 00, 99 2f 28, a9 2f 04, 99 2f 00, 99 28 30, a9 28 08, 99 28 00, 99 29 19, a9 29 05, 99 29 00, 99 2a 11, a9 2a 02, 99 2a 00, 99 2b 09, a9 2b 01, 99 2b 00, 99 30 2e, a9 30 02, 99 30 00, 99 31 25, a9 31 02, 99 31 00, 99 32 40, a9 32 01, 99 32 00, 99 33 3f, a9 33 01, 99 33 00',
  // Knobs 1 to 8, from the left.
  'b0 15 37, b0 16 2e, b0 17 01, b0 18 4b, b0 19 01, b0 1a 01, b0 1b 01, b0 1c 01',
  // Faders 1 to 9, some moved together.
  'b0 47 46, b0 49 51, b0 4a 60, b0 48 6c, b0 4b 55, b0 4c 5d, b0 4d 61, b0 4e 5b, b0 4f 63',
  // Pitch and modulation wheels, then play, stop, record and loop.
  'e0 2c 40, b0 01 68, bf 73 7f, bf 73 00, bf 74 7f, bf 74 00, bf 75 7f, bf 75 00, bf 76 7f, bf 76 00',
]

export const LAUNCHKEY_MK3_49 = {
  port: 'Launchkey MK3 49 LKMK3 MIDI Out',
  messages: RECORDED.flatMap((part) => part.split(', ')).map((message) =>
    message.split(' ').map((byte) => Number.parseInt(byte, 16))
  ),
}
