import SwiftUI

/// The web app's colors, light and dark, from `public/line.css` and `public/style.css`.
extension Color {
  static let paper = Color(light: 0xffffff, dark: 0x0e1116)
  static let ink = Color(light: 0x14181f, dark: 0xf3f5f8)
  static let ink2 = Color(light: 0x5b6470, dark: 0xa3acb8)
  static let chip = Color(light: 0xeff2f6, dark: 0x1c222b)
  static let warn = Color(light: 0x8a4b00, dark: 0xffb75a)
  static let warnPaper = Color(light: 0xfff3df, dark: 0x2b2113)
  /// Yellow alone reaches only 1.7 to 1 against white, so it carries a dark edge there.
  static let yellowEdge = Color(light: 0x6b5500, dark: 0xffd84a)

  static func line(_ code: String?) -> Color {
    switch code {
    case "RD": Color(light: 0xd22b3f, dark: 0xff5a68)
    case "OR": Color(light: 0xc96a00, dark: 0xff9a3d)
    case "SV": Color(light: 0x7c858f, dark: 0xaeb7c1)
    case "BL": Color(light: 0x1668c7, dark: 0x5aa5ff)
    case "YL": Color(light: 0xf2c200, dark: 0xffd84a)
    case "GR": Color(light: 0x0b8a4b, dark: 0x3ccb80)
    default: Color(light: 0x87909b, dark: 0x5f6976)
    }
  }

  private init(light: Int, dark: Int) {
    self.init(
      uiColor: UIColor { traits in
        let hex = traits.userInterfaceStyle == .dark ? dark : light
        return UIColor(red: CGFloat(hex >> 16) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1)
      })
  }
}

/// A short upright bar in the color of each line, beside its name.
struct LineBars: View {
  var lines: [String]
  var width: CGFloat = 5
  var height: CGFloat

  var body: some View {
    HStack(spacing: 2) {
      ForEach(lines, id: \.self) { line in
        RoundedRectangle(cornerRadius: 2)
          .fill(Color.line(line))
          .strokeBorder(line == "YL" ? Color.yellowEdge : .clear, lineWidth: 1.25)
          .frame(width: width, height: height)
      }
    }
    .accessibilityHidden(true)
  }
}
