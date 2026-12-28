// Run in a shared or service worker before anything of the site's: headless
// Chromium has no other way to have the name it says there changed.
(() => {
  const { prototype } = WorkerNavigator;
  for (const name of ['userAgent', 'appVersion']) {
    const own = Object.getOwnPropertyDescriptor(prototype, name);
    const get = new Proxy(own.get, {
      apply: (...call) => Reflect.apply(...call).replace('HeadlessChrome', 'Chrome'),
    });
    Object.defineProperty(prototype, name, { ...own, get });
  }
})();
