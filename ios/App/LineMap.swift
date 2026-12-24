import SwiftUI

/// The route line, the app's one custom drawing: the shapes of `public/line.js`. Every bend is 45 degrees.
struct LineMap {
  struct Stroke {
    var points: [CGPoint]
    var radius: CGFloat
    var line: String?
    var width: CGFloat
    var dash: [CGFloat]
  }

  struct Dot {
    var at: CGPoint
    var radius: CGFloat
    /// The color of the line, around a station beside the route.
    var rim: Color?
  }

  struct Ring {
    var at: CGPoint
    var size: CGSize
    var isSmall = false
  }

  struct Train: Identifiable, Equatable {
    var id: String
    var at: CGPoint
    var turn: Angle = .zero
    var across: CGFloat = 20
  }

  var strokes: [Stroke] = []
  var dots: [Dot] = []
  var rings: [Ring] = []
  var trains: [Train] = []

  static let trainLength: CGFloat = 36
  /// Width of each line in a bundle of one, two or three, where the rider is aboard and elsewhere.
  private static let ride: [CGFloat] = [14, 8, 6]
  private static let beside: [CGFloat] = [6, 3.7, 2.8]

  /// What the drawing needs to know of a route.
  struct Subject {
    var legs: [Route.Leg]
    var endsLine: Bool
    var broken: Set<String>
    /// No trains, so the line is drawn gray.
    var isQuiet: Bool

    init(_ moment: Moment) {
      let route = moment.route
      legs = route.legs.isEmpty ? [.init(lines: [], stops: [route.from, route.to])] : route.legs
      endsLine = route.endsLine
      broken = Notices(route).broken
      isQuiet = route.trains.isEmpty
    }

    func isBroken(_ leg: Route.Leg) -> Bool { !isQuiet && leg.lines.contains(where: broken.contains) }
  }

  /// The parallel strokes of the lines of a leg along the same points.
  private mutating func bundle(_ subject: Subject, _ leg: Route.Leg, _ points: [CGPoint], ride: Bool = false, broken: Bool = false, radius: CGFloat = 16) {
    let lines: [String?] = leg.lines.isEmpty ? [nil] : leg.lines
    let width = (ride ? Self.ride : Self.beside)[min(lines.count, 3) - 1]
    for (i, line) in lines.enumerated() {
      let aside = (CGFloat(i) - CGFloat(lines.count - 1) / 2) * (width + 1)
      strokes.append(
        .init(
          points: Self.moved(points, aside), radius: radius, line: subject.isQuiet ? nil : line, width: width,
          dash: broken ? (ride ? [14, 7] : [10, 8]) : []))
    }
  }

  /// `points` moved `aside` to the right of where they lead.
  private static func moved(_ points: [CGPoint], _ aside: CGFloat) -> [CGPoint] {
    let normals = zip(points, points.dropFirst()).map { a, b in
      let length = hypot(b.x - a.x, b.y - a.y)
      return CGPoint(x: -(b.y - a.y) / length, y: (b.x - a.x) / length)
    }
    return points.enumerated().map { i, point in
      let a = normals[max(0, i - 1)], b = normals[min(normals.count - 1, i)]
      let m = aside / (1 + a.x * b.x + a.y * b.y)
      return CGPoint(x: point.x + m * (a.x + b.x), y: point.y + m * (a.y + b.y))
    }
  }

  /// A ring grows across a bundle, so that it holds every line of it.
  private static func grown(_ leg: Route.Leg) -> CGFloat { leg.lines.count > 1 ? 4 : 0 }

  /// A route going right and one step down, as a block of the saved routes.
  static func across(_ subject: Subject, trains: [(id: String, minutes: Int)], _ at: Across) -> LineMap {
    let (first, last) = (subject.legs[0], subject.legs.last!)
    let turn = at.slope + 16
    let ends = (0..<subject.legs.count - 1).map { turn + CGFloat($0) * (at.to.x - turn) / CGFloat(subject.legs.count - 1) } + [at.to.x]
    var map = LineMap()
    map.bundle(subject, first, [CGPoint(x: -10, y: at.from.y), at.from], broken: subject.isBroken(first))
    for (i, leg) in subject.legs.enumerated() {
      let end = CGPoint(x: ends[i], y: at.to.y)
      let points = i > 0
        ? [CGPoint(x: ends[i - 1], y: at.to.y), end]
        : [at.from, CGPoint(x: at.bend, y: at.from.y), CGPoint(x: at.slope, y: at.to.y), end]
      map.bundle(subject, leg, points, ride: true, broken: i > 0 && subject.isBroken(leg))
      let hops = leg.stops.count - 1
      // Closer dots than this run together and no longer read as stations.
      if leg.lines.count == 1, hops > 1, length(points) / CGFloat(hops) >= 9 {
        map.dots += (1..<hops).map { Dot(at: along(points, CGFloat($0) / CGFloat(hops)), radius: 3) }
      }
      if i > 0 {
        let tall = max(grown(leg), grown(subject.legs[i - 1]))
        map.rings.append(.init(at: points[0], size: .init(width: at.ring * 1.44, height: at.ring * 1.44 + tall), isSmall: true))
      }
    }
    if !subject.endsLine { map.bundle(subject, last, [at.to, CGPoint(x: at.width + 10, y: at.to.y)]) }
    map.rings.append(.init(at: at.from, size: .init(width: at.ring * 2, height: at.ring * 2 + grown(first))))
    map.rings.append(.init(at: at.to, size: .init(width: at.ring * 2, height: at.ring * 2 + grown(last))))

    let half = trainLength / 2
    var edge = CGFloat.infinity
    for (i, train) in trains.enumerated() {
      // 13 to a minute; a far first train waits at the side of the screen, where it can still be seen.
      var x = at.from.x - at.ring - half - 3 - CGFloat(train.minutes) * 13
      if i == 0 { x = max(x, half + 6) }
      x = min(x, edge - trainLength - 3)
      guard x >= -half else { break }
      edge = x
      map.trains.append(.init(id: train.id, at: CGPoint(x: x, y: at.from.y)))
    }
    return map
  }

  /// Where the first and the last ring of `across` are, so that words can stand beside them.
  struct Across {
    let ring: CGFloat = 12
    var width: CGFloat
    var from: CGPoint
    var bend: CGFloat
    /// The end of the slope between the two rings.
    var slope: CGFloat
    var to: CGPoint
    var height: CGFloat { to.y + ring + 5 }

    init(width: CGFloat, margin: CGFloat) {
      self.width = width
      from = CGPoint(x: min(210, width * 0.448), y: 17)
      bend = from.x + 30
      slope = bend + 48
      to = CGPoint(x: width - margin - 31, y: 17 + 48)
    }
  }

  /// A route going straight down past `rows`, the heights of its first station, its changes and its last.
  static func upright(_ subject: Subject, rows: [CGFloat], height: CGFloat) -> LineMap {
    var map = LineMap()
    let x: CGFloat = 16
    for (i, leg) in subject.legs.enumerated() {
      map.bundle(subject, leg, [CGPoint(x: x, y: rows[i]), CGPoint(x: x, y: rows[i + 1])], ride: true, broken: subject.isBroken(leg))
    }
    if !subject.endsLine { map.bundle(subject, subject.legs.last!, [CGPoint(x: x, y: rows.last!), CGPoint(x: x, y: height)], ride: true) }
    for (i, y) in rows.enumerated() {
      let isChange = i > 0 && i < rows.count - 1
      let size: CGFloat = isChange ? 18 : 24
      map.rings.append(.init(at: CGPoint(x: x, y: y), size: .init(width: size + grown(subject.legs[min(i, subject.legs.count - 1)]), height: size), isSmall: isChange))
    }
    return map
  }

  /// Every station of a route, top to bottom. `rows` holds each station's height: `before` of them, then the route's own,
  /// then those after it. A train's `row` is a place in that list, such as 2.5 between the third and the fourth.
  static func strip(_ subject: Subject, trains: [(id: String, row: Double)], rows: [CGFloat], before: Int, height: CGFloat) -> LineMap {
    let (side, main) = (CGFloat(44), CGFloat(74))
    let own = subject.legs.reduce(0) { $0 + $1.stops.count - 1 }
    let (start, end) = (rows[before], rows[before + own])
    let (first, last) = (subject.legs[0], subject.legs.last!)
    let approach = [CGPoint(x: side, y: 0), CGPoint(x: side, y: start - 36), CGPoint(x: main, y: start - 6), CGPoint(x: main, y: start)]
    let exit = [CGPoint(x: main, y: end), CGPoint(x: main, y: end + 6), CGPoint(x: side, y: end + 36), CGPoint(x: side, y: height)]
    let goesOn = rows.count > before + own + 1
    var map = LineMap()
    func beside(_ y: CGFloat, _ leg: Route.Leg) -> Dot {
      Dot(at: CGPoint(x: side, y: y), radius: 4.5, rim: .line(subject.isQuiet || leg.lines.count != 1 ? nil : leg.lines[0]))
    }

    // At the end of a line there is nothing before the first station, or after the last.
    if before > 0 { map.bundle(subject, first, approach, broken: subject.isBroken(first), radius: 10) }
    map.dots += rows[..<before].map { beside($0, first) }
    var at = before
    for (i, leg) in subject.legs.enumerated() {
      let next = at + leg.stops.count - 1
      map.bundle(subject, leg, [CGPoint(x: main, y: rows[at]), CGPoint(x: main, y: rows[next])], ride: true, broken: i > 0 && subject.isBroken(leg))
      if next > at + 1 { map.dots += (at + 1..<next).map { Dot(at: CGPoint(x: main, y: rows[$0]), radius: 3.4) } }
      if i > 0 {
        let wide = max(grown(leg), grown(subject.legs[i - 1]))
        map.rings.append(.init(at: CGPoint(x: main, y: rows[at]), size: .init(width: 18.8 + wide, height: 18.8), isSmall: true))
      }
      at = next
    }
    if goesOn { map.bundle(subject, last, exit, radius: 10) }
    map.dots += rows[(before + own + 1)...].map { beside($0, last) }
    map.rings.append(.init(at: CGPoint(x: main, y: start), size: .init(width: 26 + grown(first), height: 26)))
    map.rings.append(.init(at: CGPoint(x: main, y: end), size: .init(width: 26 + grown(last), height: 26)))

    for train in trains {
      let i = max(0, min(rows.count - 2, Int(train.row.rounded(.down))))
      let y = rows[i] + (rows[i + 1] - rows[i]) * (train.row - Double(i))
      // Past either end of the drawing there is no line to be on.
      guard y >= (before > 0 ? trainLength / 2 : start), y <= (goesOn ? height - trainLength / 2 : end) else { continue }
      let points = y <= start ? approach : y >= end ? exit : [CGPoint(x: main, y: start), CGPoint(x: main, y: end)]
      let j = max(1, points.firstIndex { y <= $0.y } ?? points.count - 1)
      let (a, b) = (points[j - 1], points[j])
      map.trains.append(
        .init(
          id: train.id, at: CGPoint(x: a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y), y: y),
          turn: .radians(atan2(b.y - a.y, b.x - a.x)), across: 22))
    }
    return map
  }

  private static func length(_ points: [CGPoint]) -> CGFloat {
    zip(points, points.dropFirst()).reduce(0) { $0 + hypot($1.1.x - $1.0.x, $1.1.y - $1.0.y) }
  }

  /// The point at a share, 0 to 1, of the way along `points`.
  private static func along(_ points: [CGPoint], _ share: CGFloat) -> CGPoint {
    var left = length(points) * share
    for (a, b) in zip(points, points.dropFirst()) {
      let side = hypot(b.x - a.x, b.y - a.y)
      if left <= side { return CGPoint(x: a.x + (b.x - a.x) * left / side, y: a.y + (b.y - a.y) * left / side) }
      left -= side
    }
    return points.last!
  }
}

extension LineMap.Stroke {
  /// The points with each corner rounded.
  var path: Path {
    Path { path in
      path.move(to: points[0])
      for i in points.indices.dropFirst().dropLast() {
        let (a, corner, b) = (points[i - 1], points[i], points[i + 1])
        let (before, after) = (hypot(corner.x - a.x, corner.y - a.y), hypot(b.x - corner.x, b.y - corner.y))
        let cut = min(radius, before / 2, after / 2)
        path.addLine(to: CGPoint(x: corner.x + (a.x - corner.x) * cut / before, y: corner.y + (a.y - corner.y) * cut / before))
        path.addQuadCurve(to: CGPoint(x: corner.x + (b.x - corner.x) * cut / after, y: corner.y + (b.y - corner.y) * cut / after), control: corner)
      }
      path.addLine(to: points.last!)
    }
  }
}

struct LineMapView: View {
  var map: LineMap
  /// Outlines the trains, because where they are is no longer known.
  var isStale: Bool

  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    ZStack {
      Canvas { context, _ in
        for stroke in map.strokes {
          let style = { StrokeStyle(lineWidth: $0, lineJoin: .round, dash: stroke.dash) }
          if stroke.line == "YL" { context.stroke(stroke.path, with: .color(.yellowEdge), style: style(stroke.width + 2.5)) }
          context.stroke(stroke.path, with: .color(.line(stroke.line)), style: style(stroke.width))
        }
        for dot in map.dots {
          let circle = Path(ellipseIn: CGRect(x: dot.at.x - dot.radius, y: dot.at.y - dot.radius, width: dot.radius * 2, height: dot.radius * 2))
          context.fill(circle, with: .color(.paper))
          if let rim = dot.rim { context.stroke(circle, with: .color(rim), lineWidth: 2.2) }
        }
        for ring in map.rings {
          let box = CGRect(x: ring.at.x - ring.size.width / 2, y: ring.at.y - ring.size.height / 2, width: ring.size.width, height: ring.size.height)
          let shape = Path(roundedRect: box, cornerRadius: min(box.width, box.height) / 2)
          context.fill(shape, with: .color(.paper))
          context.stroke(shape, with: .color(.ink), lineWidth: ring.isSmall ? 4 : 5)
        }
      }
      ForEach(map.trains) { train in
        TrainShape(across: train.across, isStale: isStale)
          .rotationEffect(train.turn)
          .position(train.at)
          .animation(reduceMotion ? nil : .timingCurve(0.3, 0.7, 0.3, 1, duration: 0.6), value: train)
      }
    }
    .accessibilityHidden(true)
  }
}

/// A train, which points where it goes.
private struct TrainShape: View {
  var across: CGFloat
  var isStale: Bool

  var body: some View {
    let body = RoundedRectangle(cornerRadius: across * 0.42)
    ZStack {
      if isStale {
        body.fill(Color.paper).stroke(Color.ink2, style: StrokeStyle(lineWidth: 2, dash: [4, 3]))
      } else {
        body.fill(Color.ink).stroke(Color.paper, lineWidth: 2.5)
      }
      Path { path in
        let middle = CGPoint(x: LineMap.trainLength * 0.62, y: across / 2)
        path.move(to: CGPoint(x: middle.x, y: middle.y - across * 0.2))
        path.addLine(to: CGPoint(x: middle.x + across * 0.2, y: middle.y))
        path.addLine(to: CGPoint(x: middle.x, y: middle.y + across * 0.2))
      }
      .stroke(isStale ? Color.ink2 : .paper, style: StrokeStyle(lineWidth: 2.4, lineCap: .round, lineJoin: .round))
    }
    .frame(width: LineMap.trainLength, height: across)
  }
}
