import os from 'node:os'
import path from 'node:path'
import process from 'node:process'

export type ConfigPlaceOptions = {
  environment?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  home?: string
}

/**
The environment variable that moves every app's config folder, for tests,
portable installs and separate profiles: each app then keeps its files in
`$TSOUNDKIT_CONFIG_DIR/app`.
*/
export const CONFIG_DIR_VARIABLE = 'TSOUNDKIT_CONFIG_DIR'

/**
The folder an app keeps its files in: `$TSOUNDKIT_CONFIG_DIR/app` where that
is set to an absolute path, then `$XDG_CONFIG_HOME/app` where that is
set to an absolute path (a relative one is ignored, as the XDG spec says),
otherwise `%APPDATA%\app` on Windows, `~/Library/Application
Support/app` on macOS and `~/.config/app` elsewhere.
*/
export const configDirectory = (
  app: string,
  {
    environment = process.env,
    platform = process.platform,
    home = os.homedir(),
  }: ConfigPlaceOptions = {}
): string => {
  const paths = platform === 'win32' ? path.win32 : path.posix
  const { join } = paths
  const override = environment[CONFIG_DIR_VARIABLE]
  if (override !== undefined && override !== '' && paths.isAbsolute(override)) {
    return join(override, app)
  }

  const xdg = environment['XDG_CONFIG_HOME']
  if (xdg !== undefined && xdg !== '' && paths.isAbsolute(xdg)) {
    return join(xdg, app)
  }

  const appData = environment['APPDATA']
  if (platform === 'win32') {
    const roaming =
      appData !== undefined && paths.isAbsolute(appData)
        ? appData
        : join(home, 'AppData', 'Roaming')
    return join(roaming, app)
  }

  return platform === 'darwin'
    ? join(home, 'Library', 'Application Support', app)
    : join(home, '.config', app)
}
