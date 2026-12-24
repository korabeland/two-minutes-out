import ActivityKit
import AppIntents
import Foundation

/// The card on the Lock Screen and beside the camera: one route, and the one train it counts to.
struct NextTrain: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    var lines: [String]
    /// "Red Line to Glenmont"
    var words: String
    var line: String?
    var trip: String?
    /// Null when no train is coming.
    var due: Date?
    /// "boarding" or "arriving", when the train was at the platform at the time of the check.
    var here: String?
    var then: Date?
    var readAt: Date
    /// The last press of ↻ got no answer, so all else is from the check before it.
    var couldNotCheck = false
  }

  var route: Int
  var station: String
}

extension NextTrain.ContentState {
  /// Follows the train of `last` while it is still coming, else the next one there is time to count to.
  init(_ reading: Reading, after last: Self? = nil) {
    let trains = reading.coming
    let same = last?.due.flatMap { Reading.nearest(to: $0, line: last?.line, trip: last?.trip, in: trains) }
    let index = same ?? trains.firstIndex { !$0.isHere } ?? trains.indices.first
    let next = index.map { trains[$0] }
    (lines, words) = takes(reading.route, next: next?.train)
    line = next?.train.line
    trip = next?.trip
    due = next?.due
    here = next.flatMap { $0.isHere ? ($0.train.min == "BRD" ? "boarding" : "arriving") : nil }
    then = index.flatMap { trains.indices.contains($0 + 1) ? trains[$0 + 1].due : nil }
    readAt = reading.readAt
  }

  /// When the card stops counting: five minutes after the check, or when the train is due if that is sooner. A train at
  /// the platform was due at the check itself, and keeps the minute for which the app says "Now".
  var goesOld: Date {
    let old = readAt.addingTimeInterval(Reading.lastKnownAfter)
    return due.map { min(old, max($0, readAt.addingTimeInterval(60))) } ?? old
  }
}

/// The card, from the app's side. There is never more than one.
enum LockScreen {
  static var route: Int? {
    Activity<NextTrain>.activities.first { $0.activityState == .active || $0.activityState == .stale }?.attributes.route
  }

  static func show(_ reading: Reading) async throws {
    await remove()
    let state = NextTrain.ContentState(reading)
    _ = try Activity.request(
      attributes: NextTrain(route: reading.route.id, station: reading.route.from),
      content: .init(state: state, staleDate: state.goesOld))
  }

  static func remove() async {
    for card in Activity<NextTrain>.activities { await card.end(nil, dismissalPolicy: .immediate) }
  }

  /// An open app passes on what it reads.
  static func tell(_ reading: Reading) async {
    for card in Activity<NextTrain>.activities where card.attributes.route == reading.route.id {
      let state = NextTrain.ContentState(reading, after: card.content.state)
      await card.update(.init(state: state, staleDate: state.goesOld))
    }
  }

  static func checkAgain() async {
    for card in Activity<NextTrain>.activities {
      guard let (reply, at) = try? await Server.route(card.attributes.route), let route = reply.live else {
        var state = card.content.state
        state.couldNotCheck = true
        await card.update(.init(state: state, staleDate: state.goesOld))
        continue
      }
      await tell(Reading(route, ageSeconds: reply.ageSeconds, repliedAt: at))
    }
  }
}

/// ↻ on the card. iOS runs it in the app, without opening it.
struct CheckAgain: LiveActivityIntent {
  static let title: LocalizedStringResource = "Check the train again"
  static let isDiscoverable = false

  func perform() async throws -> some IntentResult {
    await LockScreen.checkAgain()
    return .result()
  }
}
