// First: declares the cascade-layer order every other stylesheet lands in.
import "@ai-leash/ui/app.css";
import "./scrollbars.css";
import ReactDOM from "react-dom/client";
import { browserClock } from "./playback/clock";
import { createDirector } from "./playback/director";
import { connectEmbed, readOptions } from "./playback/embed";
import { leaveFocusToParent } from "./playback/focus";
import { EPOCH, SCENES } from "./playback/scenes";
import { Root } from "./Root";
import { markClassicScrollbars } from "./scrollbars";

leaveFocusToParent(window);
markClassicScrollbars(document);

const { scene, isEmbed } = readOptions(window.location.search);
const lessMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const director = createDirector({
  scenes: SCENES,
  clock: browserClock,
  epoch: EPOCH,
  pinned: scene,
  isStill: lessMotion.matches,
});
connectEmbed(director, window);
lessMotion.addEventListener("change", (e) => director.setStill(e.matches));

// Nothing plays while nobody can see it: a background tab, or an iframe
// scrolled out of its page's view.
let isOnScreen = true;
const updateVisible = () =>
  director.setVisible(isOnScreen && document.visibilityState === "visible");
document.addEventListener("visibilitychange", updateVisible);
new IntersectionObserver((records) => {
  isOnScreen = records.at(-1)?.isIntersecting ?? true;
  updateVisible();
}).observe(document.documentElement);
updateVisible();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <Root director={director} isEmbed={isEmbed} />,
);
