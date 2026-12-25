import SwiftUI

/// Every saved route as a piece of map, with its next trains.
struct RoutesScreen: View {
  @Environment(Trains.self) private var trains
  @Environment(\.scenePhase) private var scenePhase

  var body: some View {
    GeometryReader { screen in
      // The margin iOS gives the large title, so that everything stands under it.
      let margin: CGFloat = screen.size.width < 414 ? 16 : 20
      TimelineView(.periodic(from: .now, by: 1)) { timeline in
        ScrollView {
          VStack(alignment: .leading, spacing: 8) {
            if let failure = trains.failure { Note(words: trouble(failure, trains.routes?.first)) }
            ForEach(trains.routes ?? [], id: \.route.id) { reading in
              let moment = Moment(reading, at: timeline.date, failing: trains.failure != nil)
              NavigationLink(value: reading.route.id) {
                RouteBlock(moment: moment, width: screen.size.width).contentShape(.rect)
              }
              .buttonStyle(.plain)
              .accessibilityLabel(moment.spoken)
            }
            if isEmpty {
              // In the list, not over it: at the largest text sizes this is taller than the phone.
              noRoutes.frame(maxWidth: .infinity, minHeight: screen.size.height * 0.8)
            } else if trains.routes != nil {
              Fine(words: "Add or change routes in the web app. Times are subject to change without notice.").padding(.top, 14)
            }
          }
          .padding(.bottom, 32)
        }
        .environment(\.margin, margin)
        .toolbar {
          ToolbarItem(placement: .largeSubtitle) {
            if !isEmpty { Age(reading: trains.routes?.first, now: timeline.date).frame(maxWidth: .infinity, alignment: .leading) }
          }
        }
      }
    }
    .background(Color.paper)
    .foregroundStyle(Color.ink)
    .navigationTitle("Routes")
    .task(id: scenePhase) { if scenePhase == .active { await trains.follow() } }
  }

  /// The account has no route yet, which is not the same as no answer yet.
  private var isEmpty: Bool { trains.routes?.isEmpty == true }

  private var noRoutes: some View {
    ContentUnavailableView {
      Label("No saved routes", systemImage: "tram.fill")
    } description: {
      Text("Add a route in the web app, and its trains show here.")
    } actions: {
      Link("Open the web app", destination: Server.address).font(.headline)
    }
  }
}

private struct RouteBlock: View {
  var moment: Moment
  var width: CGFloat
  private let sizes = TextSizes()
  @Environment(\.dynamicTypeSize) private var textSize
  @Environment(\.margin) private var margin

  private var route: Route { moment.route }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Group {
        Text(route.name ?? route.to).font(.title.weight(.heavy)).tracking(-0.5)
        Takes(moment: moment)
      }
      .padding(.horizontal, margin)
      if textSize >= .xxLarge { upright } else { across }
      notes
    }
    .padding(.top, 10)
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private var across: some View {
    let at = LineMap.Across(width: width, margin: margin)
    let size = 16 * sizes.words
    // A long name moves left, over its ring still, rather than off the screen.
    let start = max(margin, min(at.from.x - at.ring - 2, width - margin - Self.width(of: route.from, size)))
    let endFits = Self.width(of: route.to, size) <= width - margin - at.slope + 4
    let map = LineMap.across(.init(moment), trains: moment.trains.map { ($0.coming.id, $0.minutes) }, at)
    return VStack(alignment: .leading, spacing: 0) {
      Text(route.from).font(.callout.weight(.semibold)).padding(.leading, start).padding(.top, 3)
      ZStack(alignment: .topLeading) {
        LineMapView(map: map, isStale: moment.isStale).frame(height: at.height)
        if endFits {
          Text(route.to)
            .font(.callout.weight(.semibold))
            .frame(maxWidth: .infinity, maxHeight: at.to.y - at.ring - 5, alignment: .bottomTrailing)
            .padding(.trailing, margin)
        }
        BigNumber(moment: moment, size: 58).padding(.leading, margin).padding(.top, at.from.y + at.ring - 3)
      }
      VStack(alignment: .trailing, spacing: 0) {
        if !endFits { Text(route.to).font(.callout.weight(.semibold)) }
        if let changes = changes(route) { Text(changes).font(.footnote.weight(.medium)).foregroundStyle(Color.ink2) }
      }
      .multilineTextAlignment(.trailing)
      .frame(maxWidth: .infinity, alignment: .trailing)
      .padding(.horizontal, margin)
    }
  }

  /// For large text: the words under each other, with the line beside them.
  private var upright: some View {
    let stops = [route.from] + route.changes.indices.map { i in
      var one = route
      (one.changes, one.legs) = ([route.changes[i]], Array(route.legs[i...]))
      return changes(one) ?? ""
    } + [route.to]
    return VStack(alignment: .leading, spacing: 12) {
      BigNumber(moment: moment, size: 58)
      VStack(alignment: .leading, spacing: 14) {
        ForEach(Array(stops.enumerated()), id: \.offset) { i, stop in
          Text(stop)
            .font(.callout.weight(.semibold))
            .row(i)
        }
      }
      .padding(.leading, 38)
      .padding(.vertical, 8)
      .beside { rows, size in LineMap.upright(.init(moment), rows: rows, height: size.height) }
    }
    .padding(.horizontal, margin)
  }

  @ViewBuilder private var notes: some View {
    let notices = Notices(route)
    VStack(alignment: .leading, spacing: 6) {
      if let slow = notices.slow { Note(words: slow.title, isSlow: true) }
      if let other = notices.other { Fine(words: other.title) }
      if route.delays == nil { Fine(words: "Delays and alerts could not be read.") }
    }
    .padding(.top, 4)
  }

  private static func width(of words: String, _ size: CGFloat) -> CGFloat {
    (words as NSString).size(withAttributes: [.font: UIFont.systemFont(ofSize: size, weight: .semibold)]).width.rounded(.up)
  }
}

/// The heights of rows of words, for the line drawn beside them.
private struct RowMiddles: PreferenceKey {
  static let defaultValue: [Int: Anchor<CGPoint>] = [:]
  static func reduce(value: inout [Int: Anchor<CGPoint>], nextValue: () -> [Int: Anchor<CGPoint>]) {
    value.merge(nextValue()) { $1 }
  }
}

extension View {
  /// Marks a row of words that has a place on the line.
  func row(_ i: Int) -> some View {
    anchorPreference(key: RowMiddles.self, value: .center) { [i: $0] }
  }

  /// Draws the line behind the rows marked inside.
  func beside(isStale: Bool = false, _ map: @escaping ([CGFloat], CGSize) -> LineMap) -> some View {
    backgroundPreferenceValue(RowMiddles.self) { middles in
      GeometryReader { space in
        if !middles.isEmpty {
          LineMapView(map: map(middles.sorted { $0.key < $1.key }.map { space[$0.value].y }, space.size), isStale: isStale)
        }
      }
    }
  }
}
