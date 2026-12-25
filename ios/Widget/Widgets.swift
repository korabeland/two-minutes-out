import SwiftUI
import WidgetKit

@main
struct Widgets: WidgetBundle {
  var body: some Widget {
    NextTrainCard()
  }
}

struct NextTrainCard: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: NextTrain.self) { context in
      VStack(alignment: .leading, spacing: 3) {
        HStack {
          LineName(state: context.state)
          Spacer()
          Again()
        }
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Number(context: context, size: 38)
          Known(context: context)
          Spacer(minLength: 4)
          Then(state: context.state)
        }
        Rest(context: context)
      }
      .minutesAsOnSigns()
      .padding(EdgeInsets(top: 13, leading: 16, bottom: 12, trailing: 16))
      .activityBackgroundTint(.paper)
      .activitySystemActionForegroundColor(.ink)
      // Always the dark look, as iOS gives the space beside the camera.
      .environment(\.colorScheme, .dark)
    } dynamicIsland: { context in
      DynamicIsland {
        // Only the number is short enough to stand beside the camera, and iOS cuts off what is higher than 160 points.
        DynamicIslandExpandedRegion(.leading) {
          Number(context: context, size: 28).minutesAsOnSigns().padding(.leading, 6)
        }
        DynamicIslandExpandedRegion(.trailing) { Again().padding(.trailing, 2) }
        DynamicIslandExpandedRegion(.bottom) {
          VStack(spacing: 3) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
              LineName(state: context.state)
              Spacer(minLength: 4)
              // Beside the end station there is room for only one of the two.
              if context.isStale || context.state.here != nil || context.state.then == nil {
                Known(context: context)
              } else {
                Then(state: context.state)
              }
            }
            Rest(context: context)
          }
          .minutesAsOnSigns()
          .padding(.horizontal, 6)
        }
      } compactLeading: {
        LineBars(lines: context.state.lines, width: 6, height: 18).padding(.leading, 4)
      } compactTrailing: {
        Short(context: context)
      } minimal: {
        Short(context: context)
      }
      .keylineTint(.line(context.state.line))
    }
  }
}

/// "Red Line to Glenmont", behind the line's color.
private struct LineName: View {
  var state: NextTrain.ContentState

  var body: some View {
    HStack(spacing: 7) {
      LineBars(lines: state.lines, height: 16)
      Text(state.words).font(.system(size: 15, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.8)
    }
    .foregroundStyle(Color.ink)
  }
}

private struct Again: View {
  var body: some View {
    Button(intent: CheckAgain()) {
      Image(systemName: "arrow.clockwise")
        .font(.system(size: 16, weight: .bold))
        .foregroundStyle(Color.ink)
        .frame(width: 44, height: 34)
        .background(Color.chip, in: .capsule)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Check the train again")
  }
}

/// The minutes, which iOS counts down, or the clock time where there is nothing to count to.
private struct Number: View {
  var context: ActivityViewContext<NextTrain>
  var size: CGFloat

  var body: some View {
    Group {
      if let due = context.state.due {
        if context.isStale || context.state.here != nil { Text(clock(due)) } else { MinutesLeft(due: due) }
      } else {
        Text("No times")
      }
    }
    .font(.system(size: size, weight: .heavy))
    .foregroundStyle(context.isStale ? Color.ink2 : .ink)
    .lineLimit(1)
    .minimumScaleFactor(0.6)
  }
}

/// What the clock time stands for.
private struct Known: View {
  var context: ActivityViewContext<NextTrain>
  private var isOld: Bool { context.isStale && context.state.due != nil }

  var body: some View {
    if let words = isOld ? "last known" : context.state.due == nil ? "known now" : context.state.here {
      Text(words).font(.system(size: 15, weight: .semibold)).foregroundStyle(isOld ? Color.warn : .ink).fixedSize()
    }
  }
}

private struct Then: View {
  var state: NextTrain.ContentState

  var body: some View {
    if let then = state.then {
      Text("then \(clock(then))").font(.system(size: 15, weight: .medium)).foregroundStyle(Color.ink2).fixedSize()
    }
  }
}

/// The line that fills toward the station, and how old the check is.
private struct Rest: View {
  var context: ActivityViewContext<NextTrain>
  private var state: NextTrain.ContentState { context.state }

  var body: some View {
    if let due = state.due { Track(line: state.line, readAt: state.readAt, due: due) }

    HStack {
      if state.couldNotCheck {
        Text("Could not check, \(Text.minutes(since: state.readAt)) old").foregroundStyle(Color.warn)
      } else {
        Text("Checked \(Text.minutes(since: state.readAt)) ago").foregroundStyle(Color.ink2)
      }
      Spacer(minLength: 8)
      Text(context.attributes.station).fontWeight(.semibold).foregroundStyle(Color.ink)
    }
    .font(.system(size: 15))
    .lineLimit(1)
    .minimumScaleFactor(0.8)
  }
}

/// The line, which iOS itself fills until the train is due. The ring at its end is the rider's station.
private struct Track: View {
  var line: String?
  var readAt: Date
  var due: Date

  var body: some View {
    HStack(spacing: -4) {
      // Ten minutes long, or longer for a train that is further away.
      ProgressView(timerInterval: min(readAt, due.addingTimeInterval(-600))...due, countsDown: false) {
        EmptyView()
      } currentValueLabel: {
        EmptyView()
      }
      .progressViewStyle(.linear)
      .tint(.line(line))
      .scaleEffect(y: 2.4)
      Circle().fill(Color.paper).strokeBorder(Color.ink, lineWidth: 5).frame(width: 25, height: 25)
    }
    .frame(height: 25)
    .accessibilityHidden(true)
  }
}

/// The minutes beside the camera, or the clock time once they are old.
private struct Short: View {
  var context: ActivityViewContext<NextTrain>

  var body: some View {
    Group {
      if let due = context.state.due {
        if context.isStale || context.state.here != nil { Text(clock(due)) } else { MinutesLeft(due: due, alignment: .trailing) }
      } else {
        Text("None")
      }
    }
    .font(.system(size: 16, weight: .bold))
    .foregroundStyle(Color.line(context.state.line))
    .lineLimit(1)
    .minimumScaleFactor(0.6)
    .minutesAsOnSigns()
  }
}
