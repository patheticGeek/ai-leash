(function () {
  // Tells the app which page this is, and hands it the links a sandboxed frame
  // can't follow (`ProjectPageFrame`).
  var path = "__PATH__";
  function send(message) {
    parent.postMessage({ alProjectPage: message }, "*");
  }
  function report() {
    send({ kind: "page", url: location.href, path: path });
  }
  report();
  addEventListener("hashchange", report);
  // On the window, after the page's own handlers: a link one of them deals
  // with is left alone.
  addEventListener("click", function (e) {
    if (e.defaultPrevented || e.button !== 0) return;
    var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a) return;
    var url;
    try {
      url = new URL(a.href);
    } catch (_) {
      return;
    }
    if (url.protocol === "javascript:") return;
    if (url.protocol !== location.protocol || url.host !== location.host) {
      e.preventDefault();
      send({ kind: "link", url: url.href });
      return;
    }
    // Anything but a page (a stylesheet, a Markdown file) opens in the app.
    var name = url.pathname.split("/").pop();
    if (/\.[^.]+$/.test(name) && !/\.html?$/i.test(name)) {
      e.preventDefault();
      send({ kind: "file", path: decodeURIComponent(url.pathname) });
      return;
    }
    // A new window can't open from here, so the page opens in this one.
    if (/^_(blank|top|parent)$/i.test(a.target)) {
      e.preventDefault();
      location.href = url.href;
    }
  });
})();
