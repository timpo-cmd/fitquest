// "App version" card in Settings: shows the running version, looks for a new one on tap, reloads only when told to.
// Owner: Architect. Logic: update.js (createUpdateCheck). Used by js/app.js only.
import * as ui from './ui.js';

const { h } = ui;
const MESSAGES = {
  offline: 'No connection. Try again when you are online.',
  failed: 'Could not check for updates. Try again in a moment.',
  unsupported: 'Updates are not available here (they need the installed app or a secure web address).',
};

export function createUpdateView({ check, reload = () => location.reload() }) {
  return {
    settings() {
      const status = h('p', { class: 'fq-card__subtitle', 'aria-live': 'polite' });
      const actions = h('div', { class: 'fq-row' });
      let version = '';
      const draw = ({ busy = false, result = null } = {}) => {
        const ready = result?.state === 'ready';
        status.textContent = busy ? 'Checking…'
          : ready ? `Version v${result.newest} is ready. You are using v${result.running}. Reload to switch; your data stays.`
            : result?.state === 'current' ? `You have the latest version (v${result.running}).`
              : result ? MESSAGES[result.state] : version;
        actions.replaceChildren(...[
          ready ? ui.button({ label: 'Reload now', variant: 'primary', onClick: () => reload() }) : null,
          ui.button({ label: 'Check for updates', size: ready ? 'sm' : undefined, disabled: busy, onClick: async () => {
            draw({ busy: true });
            draw({ result: await check.run() });
          } }),
        ].filter(Boolean));
      };
      check.running.then((n) => n || check.current?.()).then((n) => { version = n ? `Version v${n}` : 'Version unknown'; if (!status.textContent) status.textContent = version; });
      draw();
      return ui.card({ title: 'App version' }, status, actions);
    },
  };
}
