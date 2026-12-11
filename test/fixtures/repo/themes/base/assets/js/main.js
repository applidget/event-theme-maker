import $ from "jquery";
import uiName from "etm-fixture-ui";
import dispatch from "../../../../shared/js/dispatch";
import { countdown } from "./countdown";
import logoUrl from "../img/logo.png";
import "../css/vendor.css";

const labels = require("../data/labels.json");

class Greeter {
  #prefix = labels.prefix;

  greet(name) {
    return `${this.#prefix} ${name ?? "guest"}`;
  }
}

const loadName = async () => window.etmSettings?.name;

window.etmFixture = {
  greeting: new Greeter().greet(window.etmSettings?.name),
  ui: uiName(),
  jquery: $.fn.jquery,
  countdown: countdown(90),
  dispatched: dispatch("ready"),
  logo: logoUrl,
  loaded: loadName()
};
