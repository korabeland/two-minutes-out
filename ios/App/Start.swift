import SwiftUI

@main
struct Start: App {
  @State private var trains: Trains

  init() {
    #if targetEnvironment(simulator)
      Server.hear(ProcessInfo.processInfo.arguments)
    #endif
    // After that, because it asks for the sign-in kept on the phone.
    _trains = State(initialValue: Trains())
  }

  var body: some Scene {
    WindowGroup {
      Group {
        if trains.isSignedOut {
          SignInScreen()
        } else {
          NavigationStack {
            RoutesScreen().navigationDestination(for: Int.self) { RouteScreen(id: $0) }
          }
        }
      }
      .tint(.ink)
      .environment(trains)
    }
  }
}

/// The app's name, which only `app-name.json` holds.
let appName = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? ""
