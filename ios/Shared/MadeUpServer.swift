import Foundation

/// Stands in for the server until the app can sign in: made-up trains, in the format of the server's reply.
///
/// The trains follow the clock alone. The app and ↻, which may run in a new process, so see the same trains.
struct MadeUpServer {
  private struct Line {
    var route: Route
    /// Seconds from each train to the next, over and over.
    var gaps: [Double]
  }

  /// Seconds between two stations.
  private static let hop = 120.0
  /// How long a train stays at a platform.
  private static let stands = 20.0

  private static let lines = [
    Line(
      route: Route(
        id: 1, name: "Work", from: "Columbia Heights", to: "Navy Yard",
        legs: [
          .init(
            lines: ["GR"],
            stops: ["Columbia Heights", "U Street", "Shaw", "Mt Vernon Sq", "Gallery Place", "Archives", "L'Enfant Plaza", "Waterfront", "Navy Yard"])
        ],
        endsLine: false, changes: [], travel: .init(minutes: 16), trains: [], delays: [],
        before: ["Hyattsville", "West Hyattsville", "Fort Totten", "Georgia Ave"], after: ["Anacostia"]),
      gaps: [360, 380, 360]),
    Line(
      route: Route(
        id: 2, name: "Gym", from: "Dupont Circle", to: "Union Station",
        legs: [.init(lines: ["RD"], stops: ["Dupont Circle", "Farragut North", "Metro Center", "Gallery Place", "Judiciary Square", "Union Station"])],
        endsLine: false, changes: [], travel: .init(minutes: 10), trains: [], delays: [],
        before: ["Van Ness", "Cleveland Park", "Woodley Park"], after: ["NoMa"]),
      gaps: [420, 480, 440]),
    Line(
      route: Route(
        id: 3, name: "Dinner", from: "Farragut West", to: "Clarendon",
        legs: [.init(lines: ["OR"], stops: ["Farragut West", "Foggy Bottom", "Rosslyn", "Court House", "Clarendon"])],
        endsLine: false, changes: [], travel: .init(minutes: 8), trains: [],
        delays: [.init(lines: ["OR"], description: "Orange Line: Expect delays in both directions due to a signal problem at Ballston.")],
        before: ["Smithsonian", "Federal Triangle", "Metro Center", "McPherson Sq"], after: ["Virginia Sq"]),
      gaps: [420, 420, 440]),
  ]
  private static let ends = ["GR": "Branch Av", "RD": "Glenmont", "OR": "Vienna"]

  func answer(_ path: String, at now: Date) async throws -> Data {
    // About as long as an answer takes over the air, so that the wait for one is seen here too.
    try await Task.sleep(for: .milliseconds(300))
    if let down = Self.asked("downFrom"), now >= down { throw Server.Failure.unavailable }
    let open = URLComponents(string: path)?.queryItems?.first { $0.name == "live" }?.value.flatMap(Int.init)
    let routes = Self.lines.map { Self.route($0, at: now) }
    var closed = routes
    for i in closed.indices { (closed[i].before, closed[i].after, closed[i].trips, closed[i].moving) = (nil, nil, nil, nil) }
    return try JSONEncoder().encode(Reply(ageSeconds: 0, routes: closed, live: routes.first { $0.id == open }))
  }

  private static func route(_ line: Line, at now: Date) -> Route {
    var route = line.route
    let round = line.gaps.reduce(0, +)
    let since = now.timeIntervalSince(asked("firstTrainAt") ?? Date(timeIntervalSinceReferenceDate: 0))
    let soonest = Int((since / round).rounded(.down)) - 1
    let coming = (soonest..<soonest + 4).flatMap { turn in
      line.gaps.indices.map { place in
        let left = Double(turn) * round + line.gaps[..<place].reduce(0, +) - since
        // Metro does not name every train either, which leaves its minutes to go by.
        let id = line.route.name == "Gym" && place == 2 ? nil : "\(line.route.id)-\(turn)-\(place)"
        return (id: id, left: left + (place == 1 ? held(left) : 0))
      }
    }.filter { $0.left > -stands }.prefix(4)

    route.trains = coming.map { train in
      .init(line: route.legs[0].lines[0], destination: ends[route.legs[0].lines[0]], min: minutes(train.left), sure: true, endsBefore: nil)
    }
    route.trips = coming.map(\.id)
    let before = route.before?.count ?? 0
    let last = before + route.legs[0].stops.count - 1 + (route.after?.count ?? 0)
    // The server moves each train to agree with the whole minutes it gives for it.
    route.moving = coming.compactMap { train in
      guard let id = train.id else { return nil }
      let due = Double(Int(minutes(train.left)) ?? 0) * 60
      let calls = (-1...last).map { [$0, Int((due + Double($0 - before) * hop).rounded())] }
      let next = calls.firstIndex { $0[1] >= -Int(stands) } ?? calls.count
      return .init(id: id, calls: Array(calls[max(0, next - 1)...]))
    }
    return route
  }

  /// One train in three is held for a minute and a half when it is four minutes away. The phone learns that only from its next check.
  private static func held(_ left: Double) -> Double {
    min(90, max(0, 240 - left))
  }

  private static func minutes(_ left: Double) -> String {
    left <= 0 ? "BRD" : left < 30 ? "ARR" : String(Int((left / 60).rounded()))
  }
}

extension MadeUpServer {
  /// What a test wants of the trains, as launch arguments in seconds from the launch: `-firstTrainAt 150 -downFrom 60`.
  /// They are kept on the phone, because iOS starts a closed app for ↻ without them.
  static func hear(_ arguments: [String], at now: Date = .now) {
    for name in ["firstTrainAt", "downFrom"] {
      guard let i = arguments.firstIndex(of: "-\(name)"), arguments.indices.contains(i + 1) else { continue }
      UserDefaults.standard.set(Double(arguments[i + 1]).map { now.addingTimeInterval($0).timeIntervalSinceReferenceDate }, forKey: "made-up \(name)")
    }
  }

  private static func asked(_ name: String) -> Date? {
    (UserDefaults.standard.object(forKey: "made-up \(name)") as? Double).map(Date.init(timeIntervalSinceReferenceDate:))
  }
}
