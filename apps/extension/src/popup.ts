import browser from "webextension-polyfill";
import { mount, send } from "./ui";
import "./popup.css";

// A popup closes as soon as it loses focus, which would lose a new recovery
// phrase halfway through setup. Setup happens in a tab.
send("get_status", {}).then(({ status }) => {
  if (status !== "empty") return mount();
  browser.runtime.openOptionsPage();
  window.close();
});
