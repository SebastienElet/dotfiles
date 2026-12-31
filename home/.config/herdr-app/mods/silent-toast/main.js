import { View, div } from "gpui-kit";
import { props, closeOverlay } from "herdr";

export default class SilentToast extends View {
  init() {
    const id = props()?.overlay;
    if (id) closeOverlay(id);
  }

  render() {
    return div();
  }
}
