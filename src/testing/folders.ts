import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
Anything with ava's `t.teardown`.
*/
export type Teardown = { teardown: (run: () => void) => void }

/**
A new empty folder in the temp folder, named from `prefix`. Given a test's
`t`, it is removed when the test ends.

```ts
const folder = temporaryFolder('tbass-export-', t)
```
*/
export const temporaryFolder = (
  prefix = 'tsoundkit-',
  t?: Teardown
): string => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t?.teardown(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })
  return folder
}
