// The panel's API client and stores expect a browser; a recorder only needs their events to go nowhere.
const target = new EventTarget();
Object.assign(globalThis, { window: Object.assign(target, { location: { href: '' } }) });
