import { setProjectAnnotations } from "@storybook/react-vite";
import * as preview from "./.storybook/preview";

// Stories under test get the same decorators as in Storybook (the Astryx
// `Theme` and `LayerProvider`), so a play function sees what the canvas shows.
setProjectAnnotations([preview]);
