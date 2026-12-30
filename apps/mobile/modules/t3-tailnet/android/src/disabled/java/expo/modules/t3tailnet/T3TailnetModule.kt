package expo.modules.t3tailnet

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class T3TailnetModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("T3Tailnet")
    Function("isAvailable") { false }
  }
}
