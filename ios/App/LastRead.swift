import Foundation
import Observation

/// What the app last read, for every screen.
@MainActor @Observable
final class Trains {
  /// Every saved route, or null before the first answer.
  private(set) var routes: [Reading]?
  /// The route opened last, with where its trains are.
  private(set) var open: Reading?
  /// Why the last read failed, or null when it did not.
  private(set) var failure: Server.Failure?
  private(set) var isSignedOut: Bool

  private static let every: TimeInterval = 25
  private static let atMost: TimeInterval = 300

  init() {
    // Read here, so that a signed-out app does not open on an empty list first.
    do { isSignedOut = try SignIn.kept() == nil } catch { isSignedOut = false }
  }

  func signedIn() { isSignedOut = false }

  /// Reads now and then again and again, for as long as the screen that asks is showing.
  func follow(_ route: Int? = nil) async {
    var failures = 0
    while !Task.isCancelled {
      do {
        // Only an open route's answer names its trains, which the card needs to stay with one.
        let (reply, at) = try await Server.board(open: route ?? LockScreen.route)
        failures = 0
        failure = nil
        await take(reply, at)
      } catch {
        if Task.isCancelled { return }
        if error == .signedOut { return await signOut() }
        // Without a signal no server is asked, and the times should be back soon after the signal is.
        failures = error == .noSignal ? 0 : failures + 1
        failure = error
      }
      // Longer after each failure, so that a server in trouble is not asked more often.
      try? await Task.sleep(for: .seconds(min(Self.every * pow(2, Double(failures)), Self.atMost)))
    }
  }

  private func take(_ reply: Reply, _ at: Date) async {
    let list = reply.routes.map { route in
      Reading(route, ageSeconds: reply.ageSeconds, repliedAt: at, after: routes?.first { $0.route.id == route.id })
    }
    routes = list
    // The open route's own answer names its trains, so the card goes by that where there is one.
    var readings = list
    if let route = reply.live {
      let reading = Reading(route, ageSeconds: reply.ageSeconds, repliedAt: at, after: open?.route.id == route.id ? open : nil)
      open = reading
      readings.insert(reading, at: 0)
    } else if !has(open?.route.id) {
      open = nil
    }
    guard let card = LockScreen.route else { return }
    if let shown = readings.first(where: { $0.route.id == card }) { await LockScreen.tell(shown) } else { await LockScreen.remove() }
  }

  /// False once the route has been deleted in the web app. True before the first answer.
  func has(_ route: Int?) -> Bool {
    routes?.contains { $0.route.id == route } ?? true
  }

  private func signOut() async {
    (routes, open, failure, isSignedOut) = (nil, nil, nil, true)
    await LockScreen.remove()
  }
}
