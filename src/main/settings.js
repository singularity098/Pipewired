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

/**
 * A setting's value as PipeWire understands what's in the file: it reads "48000" and 48000 alike,
 * takes a single rate for a list, and falls back to its default for anything else.
 */
function readValue(def, raw) {
  const num = (v) => {
    const n = typeof v === 'string' && v.trim() ? Number(v) : v;
    return typeof n === 'number' && Number.isFinite(n) ? n : null;
  };
  if (def.type === 'bool') {
    if (raw === true || raw === 'true' || num(raw) === 1) return true;
    return raw === null ? def.default : false;
  }
  if (def.type === 'rates') {
    const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,[\]]+/) : [raw];
    const rates = list.map(num).filter((n) => n !== null);
    return rates.length ? rates : def.default;
  }
  const n = num(raw);
  return n === null ? def.default : n;
}

const HEADER = (what) =>
  `# Managed by Pipewired: ${what}\n# Remove this file (or turn the option off in Pipewired) to undo.\n\n`;

/*
 * A tweak is either one drop-in ({ app, file, content }) or several files ({ files: [...] }).
 * `app` is 'pipewire', 'wireplumber' or 'systemd' (~/.config/systemd/user, see
 * config.isManagedSystemdPath). `units` lists systemd services a tweak adds, so restarting
 * PipeWire can stop them after the tweak is turned off.
 */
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
  {
    id: 'hdmiKeepAlive',
    requires: 'wireplumber-conf',
    label: 'Stop the receiver or TV cutting off the first sound (HDMI/DisplayPort)',
    help: 'For sound going over HDMI or DisplayPort into a receiver, soundbar or TV that misses the start of sounds after a quiet spell. Adds a small background service that keeps a silent stream playing, plus inaudible noise, so the receiver never loses the signal. Starts automatically with PipeWire.',
    note: 'Also adds a systemd user service in ~/.config/systemd/user that starts with PipeWire.',
    files: [
      {
        app: 'wireplumber',
        file: 'wireplumber.conf.d/90-pipewired-hdmi-keepalive.conf',
        content:
          `# Managed by Pipewired: keep HDMI/DisplayPort receivers locked on to the signal.\n` +
          `# Part of a tweak that also adds pipewired-hdmi-keepalive.service; turn the option off in\n` +
          `# Pipewired to remove all of it.\n\n` +
          `monitor.alsa.rules = [
    {
        matches = [
            { node.name = "~alsa_output.*hdmi.*" }
            # laptops with UCM profiles: ...HiFi__HDMI1__sink
            { node.name = "~alsa_output.*HDMI.*" }
        ]
        actions = {
            update-props = {
                session.suspend-timeout-seconds = 0
                node.pause-on-idle = false
                # Inaudible noise instead of digital silence, so the receiver sees a signal.
                dither.noise = 2
            }
        }
    }
]
`,
      },
      {
        app: 'systemd',
        file: 'pipewired-hdmi-keepalive.service',
        content:
          `# Managed by Pipewired. Turn the HDMI option off in Pipewired to remove this.\n` +
          `# Plays silence to the default output so HDMI/DisplayPort receivers never lose the signal.\n` +
          `[Unit]
Description=Pipewired: keep the HDMI/DisplayPort audio link alive
After=pipewire.service wireplumber.service
PartOf=pipewire.service

[Service]
# PipeWire before 1.4 has no --raw: there, "-" alone means raw samples.
ExecStart=/bin/sh -c "raw=; pw-cat --help | grep -q -e --raw && raw=--raw; exec pw-cat --playback $$raw --format=s16 --rate=48000 --channels=2 -P '{ node.name = pipewired-hdmi-keepalive }' - < /dev/zero"
Restart=always
RestartSec=2
`,
      },
      {
        app: 'systemd',
        file: 'pipewire.service.d/pipewired-hdmi-keepalive.conf',
        content:
          `# Managed by Pipewired: start the HDMI keep-alive together with PipeWire.\n` +
          `[Unit]
Wants=pipewired-hdmi-keepalive.service
`,
      },
    ],
    units: ['pipewired-hdmi-keepalive.service'],
  },
];

const MANAGED_DROPIN = '99-pipewired.conf';
const MANAGED_HEADER =
  '# Managed by Pipewired.\n' +
  '# Settings here override the system defaults. You may edit this file by hand;\n' +
  '# Pipewired keeps your changes and comments.\n\n';

const TWEAK_UNITS = TWEAKS.flatMap((t) => t.units || []);

module.exports = { SETTINGS, TWEAKS, TWEAK_UNITS, MANAGED_DROPIN, MANAGED_HEADER, RATES, QUANTA, readValue };
