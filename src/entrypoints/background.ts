import { defineBackground } from "wxt/utils/define-background";
import { registerBackgroundListeners } from "@/services/background-handlers";

export default defineBackground(() => {
  // MV3 requires all event listeners to be registered synchronously on initial worker startup.
  registerBackgroundListeners();
});
