export default {
  index: { display: "hidden" },
  // src/app/download: in the navbar, not the sidebar.
  download: { title: "Download", type: "page" },
  // Promote the documentation pages without an extra sidebar wrapper.
  docs: {
    display: "children",
  },
};
