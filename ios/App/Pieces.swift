import SwiftUI

/// How much what stands beside words, and the numbers, grow with the text size set on the phone. Numbers, already large, grow less.
struct TextSizes: DynamicProperty {
  @ScaledMetric(relativeTo: .callout) var words: CGFloat = 1
  @ScaledMetric(relativeTo: .largeTitle) var large: CGFloat = 1
}

extension EnvironmentValues {
  /// Between the words and the sides of the screen.
  @Entry var margin: CGFloat = 20
}

/// The line to take, behind its color.
struct Takes: View {
  var moment: Moment
  private let sizes = TextSizes()

  var body: some View {
    let (lines, words) = takes(moment.route, next: moment.trains.first?.coming.train)
    HStack(alignment: .firstTextBaseline, spacing: 7) {
      LineBars(lines: lines, height: 16 * sizes.words).alignmentGuide(.firstTextBaseline) { $0.height - 3 * sizes.words }
      Text(words).font(.subheadline.weight(.semibold))
    }
  }
}

/// The minutes, larger than all else.
struct BigNumber: View {
  var moment: Moment
  var size: CGFloat
  private let sizes = TextSizes()

  var body: some View {
    if let lead = moment.lead {
      HStack(alignment: .lastTextBaseline, spacing: 7) {
        if lead.isAbout { Text("about").font(.body.weight(.semibold)).foregroundStyle(Color.ink2) }
        Text(lead.big)
          .font(.system(size: size * sizes.large * (lead.isClock ? 0.62 : lead.big == "Now" ? 0.72 : 1), weight: .heavy))
          .tracking(-0.045 * size)
          .foregroundStyle(lead.isOld ? Color.ink2 : .ink)
          .contentTransition(.numericText())
        VStack(alignment: .leading, spacing: 2) {
          Text(lead.unit).font(.body.weight(.bold)).foregroundStyle(lead.isClock ? Color.ink2 : .ink)
          if !lead.then.isEmpty {
            Text("then \(lead.then.joined(separator: ", "))").font(.subheadline.weight(.medium)).foregroundStyle(Color.ink2)
          }
        }
      }
      .fixedSize(horizontal: false, vertical: true)
    } else {
      Text(without(moment.route)).font(.body.weight(.bold))
    }
  }
}

/// A delay, or a read that failed.
struct Note: View {
  var words: String
  var isSlow = false
  @Environment(\.margin) private var margin

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 9) {
      Image(systemName: isSlow ? "exclamationmark.triangle.fill" : "arrow.trianglehead.2.clockwise").accessibilityHidden(true)
      Text(words)
      Spacer(minLength: 0)
    }
    .font(.subheadline.weight(.semibold))
    .foregroundStyle(isSlow ? Color.warn : .ink)
    .padding(.horizontal, 12)
    .padding(.vertical, 10)
    .background(isSlow ? Color.warnPaper : .chip, in: .rect(cornerRadius: 14))
    .padding(.horizontal, margin)
  }
}

/// Words in the quiet color of everything beside the times.
struct Fine: View {
  var words: String
  @Environment(\.margin) private var margin

  var body: some View {
    Text(words)
      .font(.subheadline.weight(.medium))
      .foregroundStyle(Color.ink2)
      .padding(.horizontal, margin)
  }
}

/// "Updated 10 seconds ago", under the title of a screen.
struct Age: View {
  var reading: Reading?
  var now: Date

  var body: some View {
    Text(reading.map(words) ?? "Reading the times").font(.subheadline.weight(.medium)).foregroundStyle(Color.ink2)
  }

  private func words(_ reading: Reading) -> String {
    let seconds = max(0, Int(now.timeIntervalSince(reading.readAt)))
    return "Updated \(seconds < 60 ? "\(seconds) second\(seconds == 1 ? "" : "s")" : "\(seconds / 60) min") ago"
  }
}

/// What a failed read means for the times on the screen.
func trouble(_ failure: Server.Failure, _ reading: Reading?) -> String {
  (failure == .noSignal ? "No signal. " : "Metro’s data is not answering. ") + (reading == nil ? "The app will try again." : "Showing the last known times.")
}
