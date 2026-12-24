import SwiftUI

@main
struct Start: App {
  @State private var trains = Trains()

  init() {
    MadeUpServer.hear(ProcessInfo.processInfo.arguments)
  }

  var body: some Scene {
    WindowGroup {
      NavigationStack {
        RoutesScreen().navigationDestination(for: Int.self) { RouteScreen(id: $0) }
      }
      .tint(.ink)
      .environment(trains)
    }
  }
}

/// The app's name, which only `app-name.json` holds.
let appName = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? ""
