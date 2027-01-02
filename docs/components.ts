import DemoVideo from "@timmo001/docs-kit/blume/demo-video.astro";
import FeatureGrid from "@timmo001/docs-kit/blume/feature-grid.astro";
import Feature from "@timmo001/docs-kit/blume/feature.astro";
import InstallOption from "@timmo001/docs-kit/blume/install-option.astro";
import InstallSwitch from "@timmo001/docs-kit/blume/install-switch.astro";
import LandingOpening from "@timmo001/docs-kit/blume/landing-opening.astro";
import MovedSections from "@timmo001/docs-kit/blume/moved-sections.astro";
import Question from "@timmo001/docs-kit/blume/question.astro";
import { defineComponents } from "blume";

import HeaderSearch from "./components/header-search.astro";

export default defineComponents({
  layout: {
    Search: HeaderSearch,
  },
  mdx: {
    DemoVideo,
    Feature,
    FeatureGrid,
    InstallOption,
    InstallSwitch,
    LandingOpening,
    MovedSections,
    Question,
  },
});
