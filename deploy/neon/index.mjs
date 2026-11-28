import { createControlPlane } from '../../services/control-plane/src/server.mjs';
import assets from 'agus-web-assets';
import { app, fixture } from 'agus-public-release';
import { createNeonHandler } from './adapter.mjs';
import { neonRuntimeEnv } from './bindings.mjs';

export default createNeonHandler({
  assets,
  androidApk: app.startsWith('UEsD') ? Buffer.from(app, 'base64') : null,
  maintenance: process.env.AGUS_NEON_API_MAINTENANCE === '1',
  createService: () => createControlPlane({
    env: neonRuntimeEnv(process.env),
    demonstrationApk: fixture.startsWith('UEsD') ? Buffer.from(fixture, 'base64') : undefined,
  }),
  reportError: error => {
    if (error.name !== 'AbortError') console.error('AGUS AI control-plane request unavailable', error.name);
  },
});
