import Foundation
import Testing

/// Intent: the approved plan for the app's screens. They show the next trains and delays of the server's own reply, how old
/// they are, and the last known times when no new ones can be read.
struct RouteTests {
  /// `board.json` is what the server answers on its made-up feeds, held to that by `test/app.test.ts`.
  @Test("reads the server's reply")
  func reply() throws {
    let file = try #require(Bundle(for: Here.self).url(forResource: "board", withExtension: "json"))
    let reply = try JSONDecoder().decode(Reply.self, from: Data(contentsOf: file))
    func spoken(_ route: Route) -> String { Moment(Reading(route, ageSeconds: reply.ageSeconds, repliedAt: morning), at: morning).spoken }

    #expect(
      reply.routes.map(spoken) == [
        "Errands. Blue, Orange or Silver Line, 4 minutes, then 7 minutes. Fennel Hill to Reef Park, change at Reef Common for Yellow.",
        "Green Line to GRANITE POINT, 11 minutes, then 35 minutes. Opal Terrace to Glimmer Heights, change at Kelp Common for Red.",
      ])
    #expect(Notices(reply.routes[0]).other?.title == "Alert for the Yellow, Silver, Blue and Orange Lines")

    let live = try #require(reply.live)
    #expect(live.trips == ["trip-19", "trip-20"])
    let train = try #require(live.moving?.first)
    #expect(Whereabouts.row(train.calls, after: 150) == 3.5)
    #expect(Whereabouts.row(train.calls, after: 330) == nil)
  }

  @Test(
    "counts down between reads, and gives way to the last known times",
    arguments: [
      (-0.5, false, "4 min, then 9, 20"),
      (0, false, "4 min, then 9, 20"),
      (59, false, "4 min, then 9, 20"),
      (60, false, "3 min, then 8, 19"),
      (60, true, "about 3 min, then 8, 19"),
      (240, false, "Now arriving, then 5, 16"),
      (300, false, "4 min, then 15"),
      (301, false, "8:49 last known, then 9:00"),
    ])
  func minutes(elapsed: TimeInterval, isFailing: Bool, says: String) throws {
    let lead = try #require(Moment(reading([("a", "4"), ("b", "9"), ("c", "20")]), at: morning + elapsed, failing: isFailing).lead)
    #expect("\(lead.isAbout ? "about " : "")\(lead.big) \(lead.unit), then \(lead.then.joined(separator: ", "))" == says)
  }

  @Test(
    "tells notices that hold trains up from the rest",
    arguments: [
      ("Orange Line: Expect delays because of a signal problem.", "Delays on the Orange Line", nil),
      ("Trains share one track between two stations.", "Service disrupted on the Orange Line", nil),
      ("A new canopy opens this weekend, with no delays.", nil, "Alert for the Orange Line"),
    ] as [(String, String?, String?)])
  func notices(words: String, slow: String?, other: String?) {
    var route = reading([("a", "4")]).route
    route.delays = [.init(lines: ["OR"], description: words)]
    #expect(Notices(route).slow?.title == slow)
    #expect(Notices(route).other?.title == other)
  }
}

private final class Here {}

/// 8:40 today, wherever the phone is.
let morning = Calendar.current.date(bySettingHour: 8, minute: 40, second: 0, of: .now)!

/// A route on the Orange Line, read at `at`, with its next trains: Metro's name for each and its minutes.
func reading(_ trains: [(trip: String?, minutes: String)], at: Date = morning) -> Reading {
  let route = Route(
    id: 1, from: "Linden Junction", to: "Opal Terrace", legs: [.init(lines: ["OR"], stops: ["Linden Junction", "Opal Terrace"])],
    endsLine: true, changes: [], trains: trains.map { .init(line: "OR", destination: "Opal Terrace", min: $0.minutes, sure: true) },
    delays: [], trips: trains.map(\.trip))
  return Reading(route, ageSeconds: 0, repliedAt: at)
}
