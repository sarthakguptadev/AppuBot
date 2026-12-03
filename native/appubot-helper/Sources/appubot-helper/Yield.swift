import Foundation
import CoreGraphics

// Giving the keyboard and mouse back: what this helper holds down is always let go, a command still sending can be
// stopped, and a step that sends real input can watch for the person's own and stop for it.

/// Marks the events this helper posts, so a tap can tell them from the person's own (UserWatch).
let ownEventMark: Int64 = 0x4150_5042

// MARK: - What is held down

/// Keys and buttons this helper has pressed and not yet let go of, each with how to let it go. A command that fails
/// or is stopped part-way releases them (runCommand), `release_input` does when the app asks, and the helper does
/// before it exits: nothing stays pressed for the person to find.
enum Held {
    private static var releases: [String: () -> Void] = [:]
    private static let lock = NSLock()

    static func down(_ id: String, release: @escaping () -> Void) {
        lock.lock()
        releases[id] = release
        lock.unlock()
    }

    static func up(_ id: String) {
        lock.lock()
        releases[id] = nil
        lock.unlock()
    }

    @discardableResult
    static func releaseAll() -> Int {
        lock.lock()
        let all = releases
        releases.removeAll()
        lock.unlock()
        for release in all.values { release() }
        return all.count
    }
}

/// Lets go of every key and button this helper holds (also the ones `mouse_down` holds on purpose).
@discardableResult
func releaseInput() -> Int {
    heldButtons.removeAll()
    return Held.releaseAll()
}

// MARK: - Stopping a command that is still sending

/// A stop asked for while a command is still sending (a drag under way, a long text): the reader thread raises it the
/// moment `release_input` or `quit` comes in, and the sending loops check it between events.
enum Interrupt {
    private static var raised = false
    private static let lock = NSLock()

    static func raise() {
        lock.lock()
        raised = true
        lock.unlock()
    }

    static func clear() {
        lock.lock()
        raised = false
        lock.unlock()
    }

    static func check() throws {
        lock.lock()
        let stop = raised
        lock.unlock()
        if stop { throw HelperError("interrupted", "stopped before it finished; what it held is released") }
    }
}

/// Is this protocol line a command that stops input (`release_input`, `quit`)? Told from the line as it comes in,
/// before its turn in the command queue.
func stopsInput(_ line: String) -> Bool {
    guard line.contains("release_input") || line.contains("quit"),
          let object = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
          let cmd = object["cmd"] as? String else { return false }
    return cmd == "release_input" || cmd == "quit"
}

func cmdReleaseInput(_ p: Params) throws -> Any {
    Interrupt.clear()
    return ["released": releaseInput()] as [String: Any]
}

// MARK: - The person's own input

/// Hears the person's own keyboard and mouse while a step sends real input to a window it brought forward: an event
/// tap that passes everything on and notes when an event came that this helper did not post.
final class UserWatch: @unchecked Sendable {
    static let shared = UserWatch()
    private let lock = NSLock()
    private var tap: CFMachPort?
    private var watching = false
    private var lastInput: CFAbsoluteTime = 0

    /// Starts watching; false when macOS lets this process tap no events (then nothing is watched).
    func begin() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if tap == nil {
            var mask: CGEventMask = 0
            for type in userInputTypes { mask |= CGEventMask(1) << CGEventMask(type.rawValue) }
            // listening takes the Input Monitoring grant; with Accessibility alone a tap that hands every event on is allowed
            let listening = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .listenOnly,
                                              eventsOfInterest: mask, callback: userWatchCallback, userInfo: nil)
            let made = listening ?? CGEvent.tapCreate(tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .defaultTap,
                                                      eventsOfInterest: mask, callback: userWatchCallback, userInfo: nil)
            guard let made else { return false }
            tap = made
            let thread = Thread {
                CFRunLoopAddSource(CFRunLoopGetCurrent(), CFMachPortCreateRunLoopSource(kCFAllocatorDefault, made, 0), .commonModes)
                CFRunLoopRun()
            }
            thread.name = "user-watch"
            thread.start()
        }
        watching = true
        if let tap { CGEvent.tapEnable(tap: tap, enable: true) }
        return true
    }

    func end() {
        lock.lock()
        defer { lock.unlock() }
        watching = false
        if let tap { CGEvent.tapEnable(tap: tap, enable: false) }
    }

    fileprivate func seen(_ type: CGEventType, _ event: CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            lock.lock()
            let again = watching ? tap : nil
            lock.unlock()
            if let again { CGEvent.tapEnable(tap: again, enable: true) }
            return
        }
        if event.getIntegerValueField(.eventSourceUserData) == ownEventMark { return }
        lock.lock()
        lastInput = CFAbsoluteTimeGetCurrent()
        lock.unlock()
    }

    func acted(since start: CFAbsoluteTime) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return lastInput >= start
    }
}

private let userWatchCallback: CGEventTapCallBack = { _, type, event, _ in
    UserWatch.shared.seen(type, event)
    return Unmanaged.passUnretained(event)
}

/// One command's watch for the person (`yield_to_user`): `check` fails with `user_active` once they touch the
/// keyboard or mouse, and with `interrupted` once the app asked to stop.
struct UserYield {
    let on: Bool
    let start: CFAbsoluteTime

    init(_ p: Params) throws {
        let wanted = try p.bool("yield_to_user") ?? false
        start = CFAbsoluteTimeGetCurrent()
        on = wanted && UserWatch.shared.begin()
    }

    func check(_ sent: String = "nothing was sent") throws {
        try Interrupt.check()
        if on && UserWatch.shared.acted(since: start) {
            throw HelperError("user_active", "the person started using the keyboard or mouse: \(sent)")
        }
    }

    func end() {
        if on { UserWatch.shared.end() }
    }
}
