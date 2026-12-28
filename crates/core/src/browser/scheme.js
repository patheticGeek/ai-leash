// Run in the browser's settings page: does what its own switch for light and
// dark does. False when that page isn't there yet.
async (isDark) => {
  if (location.href === 'about:blank' || document.readyState !== 'complete') return false;
  const {
    ColorSchemeMode,
    CustomizeColorSchemeModeClientCallbackRouter: Client,
    CustomizeColorSchemeModeHandlerFactory: Factory,
    CustomizeColorSchemeModeHandlerRemote: Handler,
  } = await import(
    'chrome://resources/cr_components/customize_color_scheme_mode/customize_color_scheme_mode.mojom-webui.js'
  );
  const [handler, client] = [new Handler(), new Client()];
  Factory.getRemote().createCustomizeColorSchemeModeHandler(
    client.$.bindNewPipeAndPassRemote(),
    handler.$.bindNewPipeAndPassReceiver(),
  );
  const kept = new Promise((done) => client.setColorSchemeMode.addListener(done));
  const mode = isDark ? ColorSchemeMode.kDark : ColorSchemeMode.kLight;
  handler.setColorSchemeMode(mode);
  // Asks for the one it has now. A company's rules may not let it change.
  handler.initializeColorSchemeMode();
  if ((await kept) !== mode) throw new Error('it keeps another');
  // This page follows it like any other.
  while (matchMedia('(prefers-color-scheme: dark)').matches !== isDark) {
    await new Promise((done) => setTimeout(done, 16));
  }
  return true;
}
