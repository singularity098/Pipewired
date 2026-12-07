'use strict';
/*
 * The catalogue of settings and tweaks Pipewired exposes.
 *
 * "settings" are single values inside a config section; they're edited in place (in the
 * user's own file when they already set it there, otherwise in Pipewired's managed drop-in).
 * "tweaks" are whole drop-in files that Pipewired creates or removes.
 */

const RATES = [44100, 48000, 88200, 96000, 176400, 192000];
const QUANTA = [32, 64, 128, 256, 512, 1024, 2048, 4096, 8192];

const SETTINGS = [
  {
    id: 'rate',
    group: 'audio',
    app: 'pipewire',
    conf: 'pipewire.conf',
    path: ['context.properties', 'default.clock.rate'],
    type: 'enum',
    options: RATES,
    default: 48000,
    label: 'Sample rate',
    help: 'How many samples per second PipeWire processes. 48 kHz suits almost everything; music producers sometimes prefer 44.1 or 96 kHz.',
  },
  {
    id: 'quantum',
    group: 'audio',
    app: 'pipewire',
    conf: 'pipewire.conf',
    path: ['context.properties', 'default.clock.quantum'],
    type: 'enum',
    options: QUANTA,
    default: 1024,
    label: 'Buffer size',
    help: 'How much audio is processed at once. Smaller buffers mean less delay but more CPU use and a higher risk of crackles.',
  },
  {
    id: 'allowedRates',
    group: 'advanced',
    app: 'pipewire',
    conf: 'pipewire.conf',
    path: ['context.properties', 'default.clock.allowed-rates'],
    type: 'rates',
    options: RATES,
    default: [48000],
    label: 'Allowed sample rates',
    help: 'Rates PipeWire may switch to automatically to match what is playing, avoiding resampling. Include your main sample rate.',
  },
  {
    id: 'minQuantum',
    group: 'advanced',
    app: 'pipewire',
    conf: 'pipewire.conf',
    path: ['context.properties', 'default.clock.min-quantum'],
    type: 'enum',
    options: [16, 32, 64, 128, 256, 512, 1024],
    default: 32,
    label: 'Minimum buffer size',
    help: 'The smallest buffer an application may request.',
  },
  {
    id: 'maxQuantum',
    group: 'advanced',
    app: 'pipewire',
    conf: 'pipewire.conf',
    path: ['context.properties', 'default.clock.max-quantum'],
    type: 'enum',
    options: [512, 1024, 2048, 4096, 8192],
    default: 2048,
    label: 'Maximum buffer size',
    help: 'The largest buffer an application may request.',
  },
  {
    id: 'btAutoswitch',
    group: 'bluetooth',
    app: 'wireplumber',
    conf: 'wireplumber.conf',
    requires: 'wireplumber-conf',
    path: ['wireplumber.settings', 'bluetooth.autoswitch-to-headset-profile'],
    type: 'bool',
    default: true,
    label: 'Switch headsets to call mode when a mic is used',
    help: 'When an app starts recording, Bluetooth headsets switch to the lower-quality headset profile so their microphone works. Turn off to keep high-quality playback.',
  },
  {
    id: 'btHwVolume',
    group: 'bluetooth',
    app: 'wireplumber',
    conf: 'wireplumber.conf',
    requires: 'wireplumber-conf',
    path: ['monitor.bluez.properties', 'bluez5.enable-hw-volume'],
    type: 'bool',
    default: true,
    label: 'Use the headphones’ own volume control',
    help: 'Lets the device handle volume. Turn off if the volume is too quiet, jumps, or is out of sync.',
  },
  {
    id: 'btMsbc',
    group: 'bluetooth',
    app: 'wireplumber',
    conf: 'wireplumber.conf',
    requires: 'wireplumber-conf',
    path: ['monitor.bluez.properties', 'bluez5.enable-msbc'],
    type: 'bool',
    default: true,
    label: 'Wideband speech (mSBC) for calls',
    help: 'Clearer voice quality in headset mode. Turn off if your headset’s microphone does not work.',
  },
];

const HEADER = (what) =>
  `# Managed by Pipewired: ${what}\n# Remove this file (or turn the option off in Pipewired) to undo.\n\n`;

const TWEAKS = [
  {
    id: 'noSuspend',
    app: 'wireplumber',
    requires: 'wireplumber-conf',
    file: 'wireplumber.conf.d/90-pipewired-no-suspend.conf',
    label: 'Prevent pops and clicks when sound starts',
    help: 'Keeps audio devices awake instead of suspending them after a few seconds of silence. Fixes popping noises and cut-off first sounds, at the cost of a tiny bit of power.',
    content:
      HEADER('keep audio devices from suspending when idle') +
      `monitor.alsa.rules = [
    {
        matches = [
            { node.name = "~alsa_input.*" }
            { node.name = "~alsa_output.*" }
        ]
        actions = {
            update-props = {
                session.suspend-timeout-seconds = 0
            }
        }
    }
]

monitor.bluez.rules = [
    {
        matches = [
            { node.name = "~bluez_input.*" }
            { node.name = "~bluez_output.*" }
        ]
        actions = {
            update-props = {
                session.suspend-timeout-seconds = 0
            }
        }
    }
]
`,
  },
  {
    id: 'alsaHeadroom',
    app: 'wireplumber',
    requires: 'wireplumber-conf',
    file: 'wireplumber.conf.d/90-pipewired-alsa-headroom.conf',
    label: 'Reduce crackling and dropouts',
    help: 'Gives sound cards a little extra buffer headroom. Helps with crackling on busy systems or some USB and laptop audio chips. Adds a few milliseconds of delay.',
    content:
      HEADER('extra ALSA headroom against crackling') +
      `monitor.alsa.rules = [
    {
        matches = [
            { node.name = "~alsa_output.*" }
        ]
        actions = {
            update-props = {
                api.alsa.headroom = 1024
            }
        }
    }
]
`,
  },
];

const MANAGED_DROPIN = '99-pipewired.conf';
const MANAGED_HEADER =
  '# Managed by Pipewired.\n' +
  '# Settings here override the system defaults. You may edit this file by hand;\n' +
  '# Pipewired keeps your changes and comments.\n\n';

module.exports = { SETTINGS, TWEAKS, MANAGED_DROPIN, MANAGED_HEADER, RATES, QUANTA };
