import ActivityKit
import SwiftUI

/// One route, station by station, with its trains where they are.
struct RouteScreen: View {
  var id: Int

  @Environment(Trains.self) private var trains
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.dismiss) private var dismiss

  /// The route's own answer, or what the list knew of it until that comes.
  private var reading: Reading? {
    trains.open?.route.id == id ? trains.open : trains.routes?.first { $0.route.id == id }
  }

  var body: some View {
    TimelineView(.periodic(from: .now, by: 1)) { timeline in
      if let reading {
        let moment = Moment(reading, at: timeline.date, failing: trains.failure != nil)
        ScrollView {
          VStack(alignment: .leading, spacing: 0) {
            if let failure = trains.failure { Note(words: trouble(failure, reading)).padding(.bottom, 14) }
            if let slow = Notices(reading.route).slow {
              Note(words: "\(slow.title). \(slow.details.joined(separator: " "))", isSlow: true).padding(.bottom, 14)
            }
            VStack(alignment: .leading, spacing: 4) {
              Takes(moment: moment)
              BigNumber(moment: moment, size: 76)
            }
            .padding(.horizontal, 20)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(moment.spoken)
            if let station = moment.trains.first?.coming.train.endsBefore { Fine(words: "This train ends before \(station).") }
            if reading.route.before != nil { Stations(moment: moment).padding(.top, 12) }
            Fine(words: "Times are subject to change without notice.")
              .padding(.top, 14)
          }
          .padding(.top, 6)
          .padding(.bottom, 12)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
          ShowButton(moment: moment).padding(.horizontal, 20).padding(.vertical, 8).background(Color.paper)
        }
        .navigationTitle(reading.route.name ?? reading.route.to)
        .toolbar { ToolbarItem(placement: .subtitle) { Age(reading: reading, now: timeline.date) } }
      }
    }
    .background(Color.paper)
    .foregroundStyle(Color.ink)
    .navigationBarTitleDisplayMode(.inline)
    .task(id: scenePhase) { if scenePhase == .active { await trains.follow(id) } }
    .onChange(of: trains.has(id)) { if !trains.has(id) { dismiss() } }
  }
}

/// Every station with the time the next train is there.
private struct Stations: View {
  private struct Stop {
    var name: String
    var change: String?
    var isEnd = false
    var isOutside = false
    var hint = ""
  }

  var moment: Moment
  @Environment(\.dynamicTypeSize) private var textSize

  private var route: Route { moment.route }
  private var start: Int { route.before?.count ?? 0 }

  private var stops: [Stop] {
    let own = route.legs.enumerated().flatMap { i, leg in
      leg.stops.enumerated().dropFirst(i > 0 ? 1 : 0).map { n, name in
        let isLast = n == leg.stops.count - 1
        if i == 0 && n == 0 { return Stop(name: name, isEnd: true, hint: ", you get on here") }
        if isLast && i == route.legs.count - 1 { return Stop(name: name, isEnd: true, hint: ", you get off here") }
        if isLast { return Stop(name: name, change: "Change to the \(takes(Route(changingAt: i, of: route), next: nil).words)") }
        return Stop(name: name)
      }
    }
    return (route.before ?? []).map { Stop(name: $0, isOutside: true) } + own + (route.after ?? []).map { Stop(name: $0, isOutside: true) }
  }

  var body: some View {
    let stops = stops
    let times = times(end: stops.count - 1 - (route.after?.count ?? 0))
    let row = textSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(spacing: 10))
    VStack(alignment: .leading, spacing: 0) {
      ForEach(Array(stops.enumerated()), id: \.offset) { i, stop in
        row {
          VStack(alignment: .leading, spacing: 0) {
            // The ring stands beside the station's name, not between it and the words about the change.
            Text(stop.name)
              .font(stop.isEnd ? .title3.weight(.bold) : .callout.weight(stop.change == nil ? .medium : .bold))
              .row(i)
            if let change = stop.change { Text(change).font(.footnote.weight(.medium)).foregroundStyle(Color.ink2) }
          }
          .frame(maxWidth: textSize.isAccessibilitySize ? nil : .infinity, alignment: .leading)
          if let time = times[i] { Text(time).font(.subheadline.weight(.medium)).foregroundStyle(Color.ink2) }
        }
        .foregroundStyle(stop.isOutside ? Color.ink2 : .ink)
        .frame(maxWidth: .infinity, minHeight: 39, alignment: .leading)
        .contentShape(.rect)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(aloud("\(stop.name)\(stop.hint)\(stop.change.map { ", \($0)" } ?? "")\(times[i].map { ", \($0)" } ?? "")"))
        .accessibilityHidden(stop.isOutside)
      }
    }
    .padding(.leading, 104)
    .padding(.trailing, 20)
    .beside(isStale: moment.isStale) { rows, size in
      LineMap.strip(.init(moment), trains: places, rows: rows, before: start, height: size.height)
    }
  }

  /// When the next train is at each station.
  private func times(end: Int) -> [Int: String] {
    guard let first = moment.trains.first?.coming else { return [:] }
    var times = [start: first.due]
    // Metro's usual travel time, until the train's own times reach that far: no connecting train is known.
    var isGuess = true
    if let travel = route.travel { times[end] = first.due.addingTimeInterval(Double(travel.minutes) * 60) }
    for call in route.moving?.first(where: { $0.id == first.trip })?.calls ?? [] where (start...end).contains(call[0]) {
      times[call[0]] = moment.reading.repliedAt.addingTimeInterval(Double(call[1]))
      if call[0] == end { isGuess = false }
    }
    let isAbout = moment.isStale || Notices(route).slow != nil
    return Dictionary(uniqueKeysWithValues: times.map { ($0, "\(isAbout || $0 == end && isGuess ? "about " : "")\(clock($1))") })
  }

  private var places: [(id: String, row: Double)] {
    let elapsed = moment.now.timeIntervalSince(moment.reading.repliedAt)
    let known = (route.moving ?? []).compactMap { train in Whereabouts.row(train.calls, after: elapsed).map { (id: train.id, row: $0) } }
    let guessed = moment.trains.filter { $0.coming.trip == nil }.map { (id: $0.coming.id, row: Whereabouts.guessed($0.minutes, before: start)) }
    return known + guessed
  }
}

extension Route {
  /// The route from one of its changes on.
  fileprivate init(changingAt leg: Int, of route: Route) {
    self = route
    legs = Array(route.legs[(leg + 1)...])
  }
}

/// Puts the route's next train on the Lock Screen, and takes it off again.
private struct ShowButton: View {
  var moment: Moment
  @State private var shown = LockScreen.route
  @State private var failure: String?
  @Environment(\.openURL) private var openURL

  var body: some View {
    let isShown = shown == moment.route.id
    Button {
      Task {
        do {
          if isShown { await LockScreen.remove() } else { try await LockScreen.show(moment) }
        } catch {
          failure = ActivityAuthorizationInfo().areActivitiesEnabled
            ? "iOS could not show the train. Try again in a moment."
            : "Live Activities are off for \(appName). Turn them on in Settings to see the train on the Lock Screen."
        }
        shown = LockScreen.route
      }
    } label: {
      Text(isShown ? "Remove from Lock Screen" : "Show on Lock Screen")
        .font(.headline)
        .foregroundStyle(isShown ? Color.ink : .paper)
        .frame(maxWidth: .infinity, minHeight: 40)
    }
    .modifier(Prominence(isStrong: !isShown))
    .disabled(!isShown && moment.trains.isEmpty)
    // The card can also be swept off the Lock Screen while the app is closed.
    .onChange(of: moment.reading.repliedAt) { shown = LockScreen.route }
    .alert("Not on the Lock Screen", isPresented: .constant(failure != nil), presenting: failure) { _ in
      if !ActivityAuthorizationInfo().areActivitiesEnabled {
        Button("Open Settings") {
          failure = nil
          openURL(URL(string: UIApplication.openSettingsURLString)!)
        }
      }
      Button("OK", role: .cancel) { failure = nil }
    } message: { Text($0) }
  }
}

private struct Prominence: ViewModifier {
  var isStrong: Bool

  func body(content: Content) -> some View {
    if isStrong { content.buttonStyle(.glassProminent) } else { content.buttonStyle(.glass) }
  }
}
