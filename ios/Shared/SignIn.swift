import CryptoKit
import Foundation
import Security

/// The app's own sign-in, which a passkey makes on the server's page and which stays in this phone's secure storage.
enum SignIn {
  /// The scheme of the only address to which the server sends a code. iOS hands it to the sheet that asked, so the app
  /// does not register it as its own.
  static let scheme = "com.korabeland.two-minutes-out"

  /// One go at signing in. The page's code is worth nothing without the secret, which leaves the app only to trade it (PKCE, RFC 7636).
  struct Attempt {
    private let secret = base64url(SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) })

    var page: URL { Server.address.appending(path: "iphone").appending(queryItems: [.init(name: "challenge", value: SignIn.challenge(for: secret))]) }

    /// Trades the code in `answer`, the address the page opened, for the app's sign-in.
    func finish(_ answer: URL) async throws(Server.Failure) {
      let code = URLComponents(url: answer, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "code" }?.value
      let (_, response) = try await Server.ask("/api/auth/iphone/session", sending: ["code": code ?? "", "verifier": secret])
      guard let session = response.value(forHTTPHeaderField: "Set-Cookie")?.prefix(while: { $0 != ";" }) else { throw .unavailable }
      try keep(String(session))
    }
  }

  static func challenge(for secret: String) -> String {
    base64url(Data(SHA256.hash(data: Data(secret.utf8))))
  }

  private static func base64url(_ bytes: Data) -> String {
    bytes.base64EncodedString().replacing("+", with: "-").replacing("/", with: "_").replacing("=", with: "")
  }

  private static var place: [CFString: Any] { [kSecClass: kSecClassGenericPassword, kSecAttrService: "sign-in"] }

  /// What the server knows this app by, or null when it is not signed in.
  static func kept() throws(Server.Failure) -> String? {
    var found: CFTypeRef?
    switch SecItemCopyMatching(place.merging([kSecReturnData: true]) { $1 } as CFDictionary, &found) {
    case errSecSuccess: return (found as? Data).map { String(decoding: $0, as: UTF8.self) }
    case errSecItemNotFound: return nil
    // Such as a phone that has restarted and is not unlocked yet. That does not end a sign-in.
    default: throw .unavailable
    }
  }

  static func keep(_ session: String) throws(Server.Failure) {
    SecItemDelete(place as CFDictionary)
    let new: [CFString: Any] = [
      kSecValueData: Data(session.utf8),
      // ↻ needs it while the phone is locked. It is in no backup and on no other device.
      kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
    guard SecItemAdd(place.merging(new) { $1 } as CFDictionary, nil) == errSecSuccess else { throw .unavailable }
  }

  /// Once the server has refused `session`. An answer that comes late must not end a newer sign-in.
  static func forget(_ session: String) {
    if (try? kept()) == session { SecItemDelete(place as CFDictionary) }
  }
}
