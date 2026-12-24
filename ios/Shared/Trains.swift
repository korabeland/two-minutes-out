import Foundation

/// A train still to come to the rider's station, as one read gave it.
struct Coming: Hashable, Identifiable {
  /// The same from one read to the next, so that its drawing moves instead of being drawn anew.
  var id: String
  var train: Route.Train
  /// Metro's own id for this run of the train, where it is known.
  var trip: String?
  /// Minutes left at the time of the read.
  var minutes: Int
  var due: Date

  var isHere: Bool { minutes == 0 }
}

/// One route as one read gave it.
struct Reading {
  /// After this long without a new read, minutes give way to the last known clock times.
  static let lastKnownAfter: TimeInterval = 5 * 60
  /// Two reads may put the same train this far apart.
  static let same: TimeInterval = 90

  var route: Route
  /// When the times were made.
  var readAt: Date
  /// When the reply came, which is what the calls of `moving` count from.
  var repliedAt: Date
  var coming: [Coming]

  init(_ route: Route, ageSeconds: Int, repliedAt: Date, after last: Reading? = nil) {
    self.route = route
    self.repliedAt = repliedAt
    let readAt = repliedAt.addingTimeInterval(-Double(ageSeconds))
    self.readAt = readAt
    var known = last?.coming ?? []
    coming = route.trains.enumerated().compactMap { i, train in
      guard let minutes = ["BRD", "ARR"].contains(train.min) ? 0 : train.min.flatMap(Int.init) else { return nil }
      let trip = route.trips?[i]
      let due = readAt.addingTimeInterval(Double(minutes) * 60)
      let near = Self.nearest(to: due, line: train.line, trip: trip, in: known)
      let id = near.map { known.remove(at: $0).id } ?? trip ?? UUID().uuidString
      return Coming(id: id, train: train, trip: trip, minutes: minutes, due: due)
    }
  }

  /// Which of `trains` is the one known by its trip or, where Metro names none, by its line and time.
  static func nearest(to due: Date, line: String?, trip: String?, in trains: [Coming]) -> Int? {
    if let trip, let i = trains.firstIndex(where: { $0.trip == trip }) { return i }
    return trains.indices
      .filter { trains[$0].train.line == line && abs(trains[$0].due.timeIntervalSince(due)) <= same }
      .min { abs(trains[$0].due.timeIntervalSince(due)) < abs(trains[$1].due.timeIntervalSince(due)) }
  }
}

/// What a route says at one moment.
struct Moment {
  /// The big number of a route.
  struct Lead: Equatable {
    var big: String
    var unit: String
    var then: [String]
    var isOld = false
    var isAbout = false
    var isClock = false
  }

  var reading: Reading
  var now: Date
  /// The last read failed or is too long ago, so the times are not to be relied on.
  var isStale: Bool
  /// Too long ago to count from.
  var isGone: Bool
  /// The trains that have not left, soonest first, with their minutes now.
  var trains: [(coming: Coming, minutes: Int)]

  var route: Route { reading.route }

  init(_ reading: Reading, at now: Date, failing: Bool = false) {
    self.reading = reading
    self.now = now
    isGone = now.timeIntervalSince(reading.readAt) > Reading.lastKnownAfter
    isStale = failing || isGone
    // A screen's clock ticks once a second, so an answer can be newer than the last tick.
    let passed = max(0, Int((now.timeIntervalSince(reading.readAt) / 60).rounded(.down)))
    trains = reading.coming.map { ($0, $0.minutes - passed) }.filter { $0.1 >= 0 }
  }

  /// Null when no coming train has a time.
  var lead: Lead? {
    guard let (first, minutes) = trains.first else { return nil }
    let later = trains.dropFirst().prefix(2)
    if isGone {
      return Lead(big: clock(first.due), unit: "last known", then: later.map { clock($0.coming.due) }, isOld: true, isClock: true)
    }
    let isNow = minutes == 0
    return Lead(
      big: isNow ? "Now" : String(minutes),
      unit: isNow ? (first.train.min == "BRD" ? "boarding" : "arriving") : "min",
      then: later.map { $0.minutes == 0 ? "now" : String($0.minutes) },
      isOld: isStale,
      isAbout: isStale && !isNow)
  }
}

/// 8:47, in the time zone of the phone.
func clock(_ date: Date) -> String {
  // Without "AM", the ready-made styles write 08:47.
  date.formatted(
    Date.VerbatimFormatStyle(
      format: "\(hour: .defaultDigits(clock: .twelveHour, hourCycle: .oneBased)):\(minute: .twoDigits)",
      locale: Locale(identifier: "en_US"), timeZone: .autoupdatingCurrent, calendar: .init(identifier: .gregorian)))
}

/// Where trains are among the stations of the drawing.
enum Whereabouts {
  /// Seconds between two stations when the times do not say.
  private static let hop = 120.0
  /// A train is still drawn at a station this long after it was due there.
  private static let stands = 20.0

  /// A place such as 2.5, between the third and the fourth station, or null outside them. `calls` are the stations the
  /// train has still to reach, each with its seconds from the reply; station -1 is the last one before the drawing.
  static func row(_ calls: [[Int]], after elapsed: TimeInterval) -> Double? {
    let calls = calls.map { (station: Double($0[0]), seconds: Double($0[1])) }
    guard let i = calls.firstIndex(where: { $0.seconds + stands >= elapsed }), calls[i].station >= 0 else { return nil }
    let (station, seconds) = calls[i]
    let left = max(0, seconds - elapsed)
    // Where the drawing begins there is no station behind the train to hold it back, so it may be further away.
    guard i > 0 else { return station == 0 ? -left / hop : station - min(1, left / hop) }
    let previous = calls[i - 1]
    return station - min(1, left / max(1, seconds - previous.seconds)) * (station - previous.station)
  }

  /// Where to draw a train that is known only by its minutes to the station in row `start`.
  static func guessed(_ minutes: Int, before start: Int) -> Double {
    Double(start) - Double(minutes) * 0.5 - 0.12
  }
}
