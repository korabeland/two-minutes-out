import SwiftUI

/// "4 min", down to "0 min" and no further. iOS counts by itself, also after the app has closed.
struct MinutesLeft: View {
  var due: Date
  var alignment = Alignment.leading

  var body: some View {
    // How wide the text may be decides between "4 minutes", "4 min" and "4m".
    Text("00 min").fixedSize().hidden().overlay(alignment: alignment) {
      // A date range that ends, the other way to count down, is not drawn anew while the screen stays on.
      // iOS drops the seconds, and a minute that has begun counts whole here, as it does in the app.
      Text(.currentDate, format: .timer(countingDownIn: .distantPast..<due.addingTimeInterval(59), showsHours: false, maxFieldCount: 1, maxPrecision: .seconds(60)))
        .textVariant(.sizeDependent)
        // Where words may shrink, iOS shrinks the long form instead of taking a shorter one.
        .minimumScaleFactor(1)
    }
  }
}

extension Text {
  /// How long ago, up from "0 min".
  static func minutes(since date: Date) -> Text {
    Text(.dateRange(startingAt: date), format: Date.ComponentsFormatStyle(style: .abbreviated, fields: [.minute]))
  }
}

extension View {
  /// For every region with minutes in it.
  func minutesAsOnSigns() -> some View { modifier(AsOnSigns()) }
}

private struct AsOnSigns: ViewModifier {
  @Environment(\.isLuminanceReduced) private var isDark

  func body(content: Content) -> some View {
    content
      // While the screen is dark iOS draws the card for the minutes to come. If the phone wakes in the middle of
      // that, whatever is not made anew here keeps showing one of those, such as "0 min".
      .id(isDark)
      // "4 min" in every region. Some write "4 min.", and iOS goes by the region of the view, not of the format.
      .environment(\.locale, Locale(identifier: "en_US"))
  }
}
