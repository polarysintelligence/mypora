// electron-builder configuration — https://www.electron.build
//
// macOS signing: with a Developer ID certificate (CSC_LINK + CSC_KEY_PASSWORD, or CSC_NAME for one in the
// keychain) the app is signed, and notarized when APPLE_ID / APPLE_APP_SPECIFIC_PASSWORD / APPLE_TEAM_ID are set.
// Without one it is ad-hoc signed, which Apple Silicon requires for the app to launch at all.
const hasCertificate = Boolean(process.env.CSC_LINK || process.env.CSC_NAME)

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'app.mypora.editor',
  productName: 'Mypora',
  copyright: 'Copyright © 2026 Mypora contributors',
  directories: { output: 'release/${version}', buildResources: 'build' },

  // Everything the app needs is bundled by electron-vite, so no node_modules are shipped.
  files: ['out/**', 'resources/**', 'build/icon.png', 'package.json', '!**/*.map'],

  fileAssociations: [
    {
      ext: ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdwn', 'mdtxt', 'mdtext'],
      name: 'Markdown Document',
      description: 'Markdown Document',
      mimeType: 'text/markdown',
      role: 'Editor'
    }
  ],

  mac: {
    category: 'public.app-category.productivity',
    icon: 'build/icon.png',
    identity: hasCertificate ? undefined : '-',
    hardenedRuntime: true,
    extraResources: [
      // Spanish text for the folder-access prompts.
      { from: 'build/mac/es.lproj', to: 'es.lproj' },
      // Shown by Help › Licenses. On Windows electron-builder already puts it next to the executable.
      { from: 'node_modules/electron/dist/LICENSES.chromium.html', to: 'LICENSES.chromium.html' }
    ],
    target: [
      { target: 'dmg', arch: ['arm64', 'x64'] },
      { target: 'zip', arch: ['arm64', 'x64'] }
    ],
    artifactName: '${productName}-${version}-mac-${arch}.${ext}',
    extendInfo: {
      NSDesktopFolderUsageDescription: 'Mypora opens and saves the documents you choose on your Desktop.',
      NSDocumentsFolderUsageDescription: 'Mypora opens and saves the documents you choose in Documents.',
      NSDownloadsFolderUsageDescription: 'Mypora opens and saves the documents you choose in Downloads.'
    }
  },
  dmg: { artifactName: '${productName}-${version}-mac-${arch}.${ext}' },

  win: {
    icon: 'build/icon-win.png',
    target: [
      // One installer for both architectures; it installs the matching one.
      { target: 'nsis', arch: ['x64', 'arm64'] },
      // A single .exe that runs without installing; settings are kept in "Mypora Data" next to it.
      { target: 'portable', arch: ['x64'] },
      { target: 'zip', arch: ['x64', 'arm64'] }
    ],
    artifactName: '${productName}-${version}-win-${arch}.${ext}'
  },
  nsis: {
    oneClick: false,
    // elevate.exe is only needed by automatic updates, which Mypora doesn't have.
    packElevateHelper: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    shortcutName: 'Mypora',
    artifactName: '${productName}-${version}-win-setup.${ext}'
  },
  portable: { artifactName: '${productName}-${version}-win-portable.${ext}' },

  publish: null
}
