import AuthenticationServices
import SwiftUI

/// All that the app shows until its owner signs in, on the server's own page in Apple's sign-in sheet.
struct SignInScreen: View {
  @Environment(Trains.self) private var trains
  @Environment(\.webAuthenticationSession) private var sheet
  @State private var isBusy = false
  @State private var problem: String?

  var body: some View {
    GeometryReader { screen in
      // At the largest text sizes this is taller than the phone.
      ScrollView {
        ContentUnavailableView {
          Label(appName, systemImage: "tram.fill")
        } description: {
          Text("This app is private for now. If it is yours, Face ID opens it.")
        } actions: {
          VStack(spacing: 16) {
            Button {
              Task { await signIn() }
            } label: {
              Text("Sign in with Face ID").font(.headline).foregroundStyle(Color.paper).frame(minHeight: 40).padding(.horizontal, 20)
            }
            .buttonStyle(.glassProminent)
            .disabled(isBusy)
            if let problem { Text(problem).font(.subheadline.weight(.semibold)).foregroundStyle(Color.warn).multilineTextAlignment(.center) }
          }
        }
        .frame(maxWidth: .infinity, minHeight: screen.size.height)
      }
      .scrollBounceBehavior(.basedOnSize)
    }
    .background(Color.paper)
    .foregroundStyle(Color.ink)
    // ↻ can be what learns that the app is signed out, and leaves its card with the last times.
    .task { await LockScreen.remove() }
  }

  private func signIn() async {
    (isBusy, problem) = (true, nil)
    defer { isBusy = false }
    do {
      let attempt = SignIn.Attempt()
      // The sheet shares nothing with Safari, so whoever is signed in there still needs the passkey here.
      let answer = try await sheet.authenticate(using: attempt.page, callback: .customScheme(SignIn.scheme), preferredBrowserSession: .ephemeral, additionalHeaderFields: [:])
      try await attempt.finish(answer)
      trains.signedIn()
    } catch ASWebAuthenticationSessionError.canceledLogin {
      // Whoever closes the sheet knows why the app is not signed in.
    } catch Server.Failure.noSignal {
      problem = "No signal. Connect to the internet, then try again."
    } catch {
      problem = "Something went wrong. Try again."
    }
  }
}
