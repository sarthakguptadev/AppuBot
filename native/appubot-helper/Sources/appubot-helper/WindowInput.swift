import Foundation
import AppKit
import CoreGraphics
import ApplicationServices
import HeyAppuCore

// Input for one window while the person works in another: pointer and key events are posted to the window's own
// process (the real pointer stays put and no app is activated), text is written into accessibility elements, and
// scrolling goes through the scroll area. Each command picks one route before it sends anything and says which; when
// no route fits it fails with `unsupported` and has sent nothing, so the caller may try another way.

// MARK: - Posting to one process

private typealias PostToProcessFn = @convention(c) (pid_t, CGEvent) -> Void
private typealias SetWindowLocationFn = @convention(c) (CGEvent, CGPoint) -> Void
private typealias ProcessForPidFn = @convention(c) (pid_t, UnsafeMutableRawPointer) -> Int32
private typealias PostRecordFn = @convention(c) (UnsafeRawPointer, UnsafeRawPointer) -> Int32

enum ProcessInput {
    // The window server's own client library. Its per-process post is private, so it is looked up when first needed
    // and the public CGEvent.postToPid stands in when a macOS no longer has it.
    private static let skyLight: UnsafeMutableRawPointer? = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_LAZY)
    private static let loadedImages = UnsafeMutableRawPointer(bitPattern: -2)

    private static func symbol<T>(_ name: String, in image: UnsafeMutableRawPointer?, as type: T.Type) -> T? {
        guard let image, let found = dlsym(image, name) else { return nil }
        return unsafeBitCast(found, to: type)
    }

    private static let postToProcess = symbol("SLEventPostToPid", in: skyLight, as: PostToProcessFn.self)
    private static let setWindowLocation = symbol("CGEventSetWindowLocation", in: loadedImages, as: SetWindowLocationFn.self)
        ?? symbol("SLEventSetWindowLocation", in: skyLight, as: SetWindowLocationFn.self)
    private static let processForPid = symbol("GetProcessForPID", in: loadedImages, as: ProcessForPidFn.self)
    private static let postRecord = symbol("SLPSPostEventRecordTo", in: skyLight, as: PostRecordFn.self)

    /// The event's own note of the window it is for (the number an app reads as the event's window).
    private static let windowNumberField = CGEventField(rawValue: 51)

    /// A state of its own: the modifier keys the person holds don't leak into the bot's events.
    static let source = CGEventSource(stateID: .privateState)

    static var transport: String { postToProcess != nil ? "window_server" : "public" }

    /// Can a pointer event be aimed at a window here? An app drops one posted to its process unless the event names
    /// the window and the point inside it, and the second needs a call this macOS may not have.
    static var canAim: Bool { windowNumberField != nil && setWindowLocation != nil }

    static func post(_ event: CGEvent, to pid: pid_t) {
        event.setIntegerValueField(.eventSourceUserData, value: ownEventMark)
        if let send = postToProcess { send(pid, event) } else { event.postToPid(pid) }
    }

    /// Aims a pointer event at one window: its id, and the point inside it (from the window's top-left corner).
    static func aim(_ event: CGEvent, window: CGWindowID, at point: CGPoint, bounds: CGRect) {
        if let windowNumberField { event.setIntegerValueField(windowNumberField, value: Int64(window)) }
        event.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: Int64(window))
        event.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: Int64(window))
        setWindowLocation?(event, CGPoint(x: point.x - bounds.minX, y: point.y - bounds.minY))
    }

    /// Makes an app treat one of its windows as the key window, or stop, without the window server moving the
    /// keyboard: another app stays in front and keeps the person's typing. An app only takes keys posted to its
    /// process in a window it believes is key.
    @discardableResult
    static func setKey(_ key: Bool, pid: pid_t, window: CGWindowID) -> Bool {
        guard let lookup = processForPid, let send = postRecord else { return false }
        var process = [UInt32](repeating: 0, count: 2)
        guard lookup(pid, &process) == 0 else { return false }
        var record = [UInt8](repeating: 0, count: 0xf8)
        record[0x04] = 0xf8
        record[0x08] = 0x0d
        record[0x8a] = key ? 0x01 : 0x02
        for i in 0..<4 { record[0x3c + i] = UInt8((window >> (8 * UInt32(i))) & 0xff) }
        return send(process, record) == 0
    }

    static func mouse(_ type: CGEventType, pid: pid_t, window: CGWindowID, at point: CGPoint, bounds: CGRect,
                      button: CGMouseButton, clickState: Int, flags: CGEventFlags) throws {
        guard let e = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: point, mouseButton: button) else {
            throw HelperError.failed("could not create mouse event")
        }
        e.setIntegerValueField(.mouseEventClickState, value: Int64(clickState))
        e.flags = flags
        aim(e, window: window, at: point, bounds: bounds)
        post(e, to: pid)
    }

    /// A click on a window of a process: down and up for each press, the up always sent.
    static func click(pid: pid_t, window: CGWindowID, at point: CGPoint, bounds: CGRect, button: CGMouseButton,
                      count: Int, flags: CGEventFlags) throws {
        let types = mouseTypes(button)
        let held = "window-button:\(pid):\(button.rawValue)"
        for press in 1...count {
            try Interrupt.check()
            try mouse(types.down, pid: pid, window: window, at: point, bounds: bounds, button: button, clickState: press, flags: flags)
            Held.down(held) {
                _ = try? mouse(types.up, pid: pid, window: window, at: point, bounds: bounds, button: button, clickState: press, flags: flags)
            }
            sleepMs(12)
            try mouse(types.up, pid: pid, window: window, at: point, bounds: bounds, button: button, clickState: press, flags: flags)
            Held.up(held)
            if press < count { sleepMs(40) }
        }
    }
}

// MARK: - The window and its elements

struct TargetWindow {
    let pid: pid_t
    let id: CGWindowID
    let bounds: CGRect
}

func targetWindow(_ p: Params) throws -> TargetWindow {
    try requireAX()
    let pid = pid_t(try p.reqInt("pid"))
    let wid = try p.reqInt("window_id")
    guard wid > 0, wid <= Int(UInt32.max) else { throw HelperError.invalid("window_id out of range") }
    guard let info = windowInfo(CGWindowID(wid)), info.pid == pid else { throw HelperError.notFound("no window \(wid) of pid \(pid)") }
    return TargetWindow(pid: pid, id: CGWindowID(wid), bounds: info.bounds)
}

func axSettable(_ el: AXUIElement, _ attribute: String) -> Bool {
    var settable = DarwinBoolean(false)
    return AXUIElementIsAttributeSettable(el, attribute as CFString, &settable) == .success && settable.boolValue
}

/// An element's frame in one accessibility call.
func axFrameAtOnce(_ el: AXUIElement) -> CGRect? {
    var values: CFArray?
    let names: [String] = [kAXPositionAttribute, kAXSizeAttribute]
    guard AXUIElementCopyMultipleAttributeValues(el, names as CFArray, AXCopyMultipleAttributeOptions(rawValue: 0), &values) == .success,
          let pair = values as? [AnyObject], pair.count == 2,
          let origin = axPoint(pair[0]), let size = axSize(pair[1]) else { return nil }
    return CGRect(origin: origin, size: size)
}

func elementWindowID(_ el: AXUIElement) -> CGWindowID? {
    if let window = asAXElement(axAttr(el, kAXWindowAttribute)) { return axWindowID(window) }
    return axString(axAttr(el, kAXRoleAttribute)) == kAXWindowRole ? axWindowID(el) : nil
}

func axWindow(pid: pid_t, id: CGWindowID) -> AXUIElement? {
    axWindows(AXUIElementCreateApplication(pid)).first(where: { axWindowID($0) == id })
}

/// The element of a window at a screen point: the app's own answer when it is in that window, else the deepest
/// element of the window whose frame holds the point (the app answers for whichever of its windows is on top there).
func windowElement(_ win: TargetWindow, at point: CGPoint) -> AXUIElement? {
    let app = AXUIElementCreateApplication(win.pid)
    var hit: AXUIElement?
    if AXUIElementCopyElementAtPosition(app, Float(point.x), Float(point.y), &hit) == .success, let hit, elementWindowID(hit) == win.id {
        return hit
    }
    guard let root = axWindow(pid: win.pid, id: win.id) else { return nil }
    var current = root
    var found: AXUIElement?
    for _ in 0..<40 {
        guard let inside = axChildren(current, max: 400).children.last(where: { axFrameAtOnce($0)?.contains(point) ?? false }) else { break }
        current = inside
        found = inside
    }
    return found
}

/// The element of a window that has the keyboard focus (an app keeps one per window, also while it is not in front).
func windowFocusedElement(_ win: TargetWindow) -> AXUIElement? {
    let app = AXUIElementCreateApplication(win.pid)
    if let el = asAXElement(axAttr(app, kAXFocusedUIElementAttribute)), elementWindowID(el) == win.id { return el }
    guard let root = axWindow(pid: win.pid, id: win.id) else { return nil }
    if let el = asAXElement(axAttr(root, kAXFocusedUIElementAttribute)), !CFEqual(el, root) { return el }
    var queue = axChildren(root, max: 200).children
    var head = 0
    while head < queue.count && head < 1500 {
        let el = queue[head]
        head += 1
        if axBool(axAttr(el, kAXFocusedAttribute)) == true { return el }
        queue.append(contentsOf: axChildren(el, max: 200).children)
    }
    return nil
}

let textEntryRoles: Set<String> = ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"]

/// The text field an element belongs to (a hit test can land on the text inside it), else the element itself.
func textEntry(around el: AXUIElement) -> AXUIElement {
    var current = el
    for _ in 0..<4 {
        if textEntryRoles.contains(axString(axAttr(current, kAXRoleAttribute)) ?? "") { return current }
        guard let parent = asAXElement(axAttr(current, kAXParentAttribute)) else { break }
        current = parent
    }
    return el
}

// MARK: - window_click

/// Does a field have the keyboard focus of its app: by its own word, or as the element the app names as focused.
func hasFocus(_ field: AXUIElement, pid: pid_t) -> Bool {
    if axBool(axAttr(field, kAXFocusedAttribute)) == true { return true }
    guard let el = asAXElement(axAttr(AXUIElementCreateApplication(pid), kAXFocusedUIElementAttribute)) else { return false }
    return CFEqual(el, field)
}

/// window_click {pid, window_id, x, y, button?, count?, modifiers?, hover?}: a click on one window at a screen point,
/// as mouse events posted to its process. Where this macOS can't aim those (`ProcessInput.canAim`), a plain click
/// goes through accessibility instead: a text field is given the focus, a control that offers to be pressed is pressed.
func cmdWindowClick(_ p: Params) throws -> Any {
    let win = try targetWindow(p)
    guard let pt = try p.xy() else { throw HelperError.invalid("window_click requires 'x' and 'y' (screen points)") }
    guard win.bounds.contains(pt) else { throw HelperError.invalid("(\(r2(pt.x)), \(r2(pt.y))) is outside window \(win.id)") }
    let button = try parseButton(try p.string("button"))
    let count = try p.int("count") ?? 1
    guard (1...3).contains(count) else { throw HelperError.invalid("count must be 1..3") }
    let flags = try parseModifiers(try p.stringList("modifiers") ?? [])
    let hover = try p.bool("hover") ?? false
    var r: [String: Any] = ["x": r2(pt.x), "y": r2(pt.y)]

    if ProcessInput.canAim {
        // a text field under a plain click is found before the click, to see afterwards that it took the focus
        var field: AXUIElement?
        if button == .left, count == 1, flags.isEmpty, let hit = windowElement(win, at: pt) {
            let entry = textEntry(around: hit)
            if textEntryRoles.contains(axString(axAttr(entry, kAXRoleAttribute)) ?? "") { field = entry }
        }
        if hover {
            try ProcessInput.mouse(.mouseMoved, pid: win.pid, window: win.id, at: pt, bounds: win.bounds, button: button, clickState: 0, flags: flags)
            sleepMs(8)
        }
        try ProcessInput.click(pid: win.pid, window: win.id, at: pt, bounds: win.bounds, button: button, count: count, flags: flags)
        r["route"] = "process_events"
        r["transport"] = ProcessInput.transport
        // An app now and then lets a posted click on a field go by, and the typing after it would have nowhere to go:
        // a field that still lacks the focus a moment later is given it through accessibility, which is what the click meant.
        if let field {
            var focused = hasFocus(field, pid: win.pid)
            var tries = 0
            while !focused, tries < 6 {
                sleepMs(10)
                focused = hasFocus(field, pid: win.pid)
                tries += 1
            }
            if !focused, axSettable(field, kAXFocusedAttribute),
               AXUIElementSetAttributeValue(field, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success {
                r["focus"] = "accessibility"
            }
        }
        return r
    }
    guard button == .left, count == 1, flags.isEmpty, let hit = windowElement(win, at: pt) else {
        throw HelperError("unsupported", "this macOS takes no pointer events for one window, and that click has no accessibility route")
    }
    let field = textEntry(around: hit)
    let role = axString(axAttr(field, kAXRoleAttribute)) ?? ""
    if textEntryRoles.contains(role), axSettable(field, kAXFocusedAttribute) {
        let err = AXUIElementSetAttributeValue(field, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        if err == .cannotComplete {
            throw HelperError("uncertain", "the app did not answer in time: the field may or may not have the focus; look before clicking again")
        }
        guard err == .success else { throw HelperError("unsupported", "the field did not take the focus through accessibility") }
        r["route"] = "focus"
        r["role"] = role
        r["verified"] = axBool(axAttr(field, kAXFocusedAttribute)) == true
        return r
    }
    var current = hit
    for hop in 0..<3 {
        if axActions(current).contains(kAXPressAction) {
            let err = AXUIElementPerformAction(current, kAXPressAction as CFString)
            if err == .cannotComplete {
                throw HelperError("uncertain", "the app did not answer in time: it may or may not have taken the press; look before clicking again")
            }
            guard err == .success else { break }
            r["route"] = "press"
            r["role"] = axString(axAttr(current, kAXRoleAttribute)) ?? ""
            return r
        }
        guard hop < 2, let parent = asAXElement(axAttr(current, kAXParentAttribute)) else { break }
        current = parent
    }
    throw HelperError("unsupported", "nothing at that point takes a press through accessibility")
}

// MARK: - window_type

struct TextWrite {
    let route: String
    let verified: Bool
}

/// Writes text into an element at its caret (over its selection), reading the value back: an insert through its
/// selected text, else its whole value rewritten. Nil when the element takes text neither way (nothing was written).
func writeText(_ text: String, into el: AXUIElement) -> TextWrite? {
    func value() -> String? { axAttr(el, kAXValueAttribute) as? String }
    func length() -> Int? { (axAttr(el, kAXNumberOfCharactersAttribute) as? NSNumber)?.intValue ?? value().map { ($0 as NSString).length } }
    let before = value()
    let lengthBefore = length()
    var range = CFRange(location: 0, length: 0)
    var hasRange = false
    if let held = axValueStruct(axAttr(el, kAXSelectedTextRangeAttribute)), AXValueGetType(held) == .cfRange {
        hasRange = AXValueGetValue(held, .cfRange, &range)
    }
    let added = (text as NSString).length
    var expected: String?
    if let before {
        let old = before as NSString
        if hasRange, range.location >= 0, range.length >= 0, range.location + range.length <= old.length {
            expected = old.replacingCharacters(in: NSRange(location: range.location, length: range.length), with: text)
        } else {
            expected = before + text
        }
    }
    if hasRange, axSettable(el, kAXSelectedTextAttribute),
       AXUIElementSetAttributeValue(el, kAXSelectedTextAttribute as CFString, text as CFString) == .success {
        let after = value()
        if after != before || length() != lengthBefore || text.isEmpty {
            return TextWrite(route: "selected_text", verified: expected != nil && after == expected)
        }
        // an element whose value can't be read at all: the insert may have gone in, so it is not sent a second way
        if before == nil && lengthBefore == nil { return TextWrite(route: "selected_text", verified: false) }
    }
    // the whole value is rewritten only where it is text already (a slider's or a checkbox's value is not)
    guard before != nil, axSettable(el, kAXValueAttribute) else { return nil }
    let whole = expected ?? text
    guard AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, whole as CFString) == .success else { return nil }
    if hasRange, before != nil, axSettable(el, kAXSelectedTextRangeAttribute) {
        var caret = CFRange(location: range.location + added, length: 0)
        if let at = AXValueCreate(.cfRange, &caret) { AXUIElementSetAttributeValue(el, kAXSelectedTextRangeAttribute as CFString, at) }
    }
    return TextWrite(route: "value", verified: value() == whole)
}

/// Text as keystrokes posted to a window's process.
func postText(_ text: String, to win: TargetWindow, delay: Double) throws -> Int {
    // an app only takes posted keys in a window it believes is its key window
    if !windowIsFront(pid: win.pid, windowID: win.id) {
        ProcessInput.setKey(true, pid: win.pid, window: win.id)
        sleepMs(8)
    }
    var sent = 0
    let total = text.count
    for ch in text {
        do { try Interrupt.check() } catch { throw HelperError("interrupted", "stopped: typed \(sent) of \(total) characters") }
        if ch == "\n" || ch == "\r\n" || ch == "\r" { try pressKey(0x24, flags: [], holdMs: 5, to: win.pid) }
        else if ch == "\t" { try pressKey(0x30, flags: [], holdMs: 5, to: win.pid) }
        else { try postUnicode(Array(String(ch).utf16), to: win.pid) }
        sent += 1
        sleepMs(delay)
    }
    return sent
}

func isPasswordField(_ el: AXUIElement) -> Bool {
    SecureRules.isSecure(role: axString(axAttr(el, kAXRoleAttribute)) ?? "", subrole: axString(axAttr(el, kAXSubroleAttribute)) ?? "")
}

/// window_field {pid, window_id, x, y}: the element at a point of a window: its role, and whether it is a password field.
func cmdWindowField(_ p: Params) throws -> Any {
    let win = try targetWindow(p)
    guard let point = try p.xy() else { throw HelperError.invalid("window_field requires 'x' and 'y' (screen points)") }
    guard let hit = windowElement(win, at: point) else { throw HelperError.notFound("no accessibility element of window \(win.id) at that point") }
    let el = textEntry(around: hit)
    guard let role = axString(axAttr(el, kAXRoleAttribute)) else { throw HelperError("unsupported", "that element does not say what it is") }
    return ["role": role, "secure": isPasswordField(el)] as [String: Any]
}

/// How far (points) the middle of a field may be from where the caller saw it and still be the same field.
let fieldReach: CGFloat = 4

/// window_type with `only`: text for one field of one kind ("password": a password field, "field": a text field). The
/// element in the place the caller saw it is checked, given the focus, checked again and written into, all here; where
/// it takes no such write, keystrokes go out once it has the focus. `wrong_field`: nothing was typed.
func typeOnlyInto(_ only: String, _ win: TargetWindow, at point: CGPoint, text: String, delay: Double) throws -> Any {
    guard let hit = windowElement(win, at: point) else { throw HelperError("wrong_field", "there is no field at that point") }
    let el = textEntry(around: hit)
    func check() throws {
        let role = axString(axAttr(el, kAXRoleAttribute)) ?? ""
        let there = axFrameAtOnce(el).map { abs($0.midX - point.x) <= fieldReach && abs($0.midY - point.y) <= fieldReach } ?? false
        let kind = only == "password" ? isPasswordField(el) : textEntryRoles.contains(role)
        guard there, kind else { throw HelperError("wrong_field", "the element there is not such a field") }
    }
    try check()
    if !hasFocus(el, pid: win.pid), axSettable(el, kAXFocusedAttribute) {
        AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    }
    try check()
    if let done = writeText(text, into: el) { return ["route": done.route, "verified": done.verified] as [String: Any] }
    var tries = 0
    while !hasFocus(el, pid: win.pid), tries < 10 {
        sleepMs(20)
        tries += 1
    }
    guard hasFocus(el, pid: win.pid) else { throw HelperError("wrong_field", "the field did not take the focus") }
    try check()
    return ["route": "process_events", "typed_chars": try postText(text, to: win, delay: delay)] as [String: Any]
}

/// window_type {pid, window_id, text, x?, y?, focus?, route?, only?, delay_ms?}: text into the element at a point of the
/// window, else into the window's own focused element. `route`: "accessibility" (the text is written into the
/// element and read back) or "keys" (keystrokes posted to the process, for content that takes no such write).
/// `only`: see typeOnlyInto.
func cmdWindowType(_ p: Params) throws -> Any {
    let win = try targetWindow(p)
    let text = try p.reqString("text")
    let route = try p.string("route") ?? "accessibility"
    guard route == "accessibility" || route == "keys" else { throw HelperError.invalid("route must be 'accessibility' or 'keys'") }
    let delay = try p.double("delay_ms") ?? 2
    guard delay >= 0, delay <= 1000 else { throw HelperError.invalid("delay_ms must be 0..1000") }
    if let only = try p.string("only") {
        guard only == "password" || only == "field" else { throw HelperError.invalid("only must be 'password' or 'field'") }
        guard let point = try p.xy() else { throw HelperError.invalid("only requires 'x' and 'y' (screen points)") }
        return try typeOnlyInto(only, win, at: point, text: text, delay: delay)
    }
    if route == "keys" {
        let sent = try postText(text, to: win, delay: delay)
        return ["route": "process_events", "transport": ProcessInput.transport, "typed_chars": sent] as [String: Any]
    }
    let point = try p.xy()
    let focus = try p.bool("focus") ?? true
    let el: AXUIElement
    if let point {
        guard let hit = windowElement(win, at: point) else {
            throw HelperError("unsupported", "no accessibility element of window \(win.id) at (\(r2(point.x)), \(r2(point.y)))")
        }
        el = textEntry(around: hit)
    } else {
        // a click a moment ago may not have reached the app's accessibility focus yet: a text field gets a little time to show up
        func isField(_ el: AXUIElement?) -> Bool { el.map { textEntryRoles.contains(axString(axAttr($0, kAXRoleAttribute)) ?? "") } ?? false }
        var found = windowFocusedElement(win)
        var tries = 0
        while !isField(found), tries < 10 {
            sleepMs(20)
            found = windowFocusedElement(win)
            tries += 1
        }
        guard let focused = found else { throw HelperError("unsupported", "window \(win.id) has no focused element to type into") }
        el = focused
    }
    let role = axString(axAttr(el, kAXRoleAttribute)) ?? ""
    if role != "AXTextArea" && text.unicodeScalars.contains(where: { $0 == "\n" || $0 == "\r" || $0 == "\t" }) {
        throw HelperError("unsupported", "Return and Tab are keys rather than text outside a text area")
    }
    // typing into a named field starts like a click on it: the field takes the focus first
    if point != nil, focus, axBool(axAttr(el, kAXFocusedAttribute)) != true, axSettable(el, kAXFocusedAttribute) {
        AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    }
    guard let done = writeText(text, into: el) else {
        throw HelperError("unsupported", "\(role.isEmpty ? "that element" : role) takes no text through accessibility")
    }
    return ["route": done.route, "verified": done.verified, "role": role] as [String: Any]
}

// MARK: - window_key

/// window_key {pid, window_id, key, modifiers?, confirm?}: a key for one window, as key events posted to its process.
/// `confirm`: Return in a field that offers to confirm goes through that action instead. It is off unless asked for:
/// a text field ends its editing and sends its action on it, but hears no Return, which some apps wait for.
func cmdWindowKey(_ p: Params) throws -> Any {
    let win = try targetWindow(p)
    let spec = try p.reqString("key")
    guard !spec.isEmpty else { throw HelperError.invalid("'key' must not be empty") }
    let (comboMods, name) = spec.count > 1 ? splitCombo(spec) : ([], spec)
    var flags = try parseModifiers((try p.stringList("modifiers") ?? []) + comboMods)
    guard let key = resolveKey(name) else { throw HelperError.invalid("unknown key '\(name)'") }
    flags.formUnion(key.extraFlags)
    let confirm = try p.bool("confirm") ?? false
    if confirm, flags.isEmpty, key.code == 0x24 || key.code == 0x4C, let el = windowFocusedElement(win), axActions(el).contains(kAXConfirmAction) {
        let err = AXUIElementPerformAction(el, kAXConfirmAction as CFString)
        if err == .success { return ["route": "confirm", "key": key.name] as [String: Any] }
        if err == .cannotComplete {
            throw HelperError("uncertain", "the app did not answer in time: it may or may not have taken Return; look before sending it again")
        }
    }
    // an app only takes posted keys in a window it believes is its key window
    if !windowIsFront(pid: win.pid, windowID: win.id) {
        ProcessInput.setKey(true, pid: win.pid, window: win.id)
        sleepMs(8)
    }
    try pressKey(key.code, flags: flags, holdMs: 12, to: win.pid)
    return ["route": "process_events", "transport": ProcessInput.transport, "key": key.name, "modifiers": modifierNames(flags)] as [String: Any]
}

// MARK: - window_scroll

/// How far one line of scrolling moves a scroll area, in points.
let scrollLinePoints = 20.0

struct BarMove {
    let bar: AXUIElement
    let from: Double
    let to: Double
}

func scrollArea(around el: AXUIElement) -> AXUIElement? {
    var current = el
    for _ in 0..<14 {
        if axString(axAttr(current, kAXRoleAttribute)) == "AXScrollArea" { return current }
        guard let parent = asAXElement(axAttr(current, kAXParentAttribute)) else { return nil }
        current = parent
    }
    return nil
}

/// How long (or wide) everything inside a scroll area is, from the frames of its contents; nil when that can't be told.
func contentExtent(_ area: AXUIElement, vertical: Bool) -> CGFloat? {
    var parts = (axAttr(area, kAXContentsAttribute) as? [AnyObject])?.compactMap(asAXElement) ?? []
    if parts.isEmpty { parts = axChildren(area, max: 301).children.filter { axString(axAttr($0, kAXRoleAttribute)) != "AXScrollBar" } }
    guard !parts.isEmpty, parts.count <= 300 else { return nil }
    var low = CGFloat.greatestFiniteMagnitude
    var high = -CGFloat.greatestFiniteMagnitude
    for part in parts {
        guard let frame = axFrameAtOnce(part) else { continue }
        low = min(low, vertical ? frame.minY : frame.minX)
        high = max(high, vertical ? frame.maxY : frame.maxX)
    }
    return high > low ? high - low : nil
}

/// Where a scroll bar has to go for the area to move by so many lines; nil when the area can't be scrolled this way.
func barMove(_ area: AXUIElement, vertical: Bool, lines: Double) -> BarMove? {
    guard let bar = asAXElement(axAttr(area, vertical ? kAXVerticalScrollBarAttribute : kAXHorizontalScrollBarAttribute)),
          let now = (axAttr(bar, kAXValueAttribute) as? NSNumber)?.doubleValue,
          axSettable(bar, kAXValueAttribute),
          let view = axFrameAtOnce(area),
          let content = contentExtent(area, vertical: vertical) else { return nil }
    let shown = vertical ? view.height : view.width
    guard content > shown + 1 else { return nil }
    return BarMove(bar: bar, from: now, to: min(1, max(0, now + lines * scrollLinePoints / Double(content - shown))))
}

/// window_scroll {pid, window_id, x, y, dx?, dy?, route?, clicks?}: lines, dy > 0 scrolls down and dx > 0 right. With
/// `clicks`, the wheel route posts one line-unit event per line, as a mouse wheel's clicks. `route`:
/// "scroll_bar" (the scroll area's bar is moved), "wheel" (one wheel event posted to the process), or "auto": the
/// bar when the area at the point has one that can be set, else the wheel.
func cmdWindowScroll(_ p: Params) throws -> Any {
    let win = try targetWindow(p)
    guard let pt = try p.xy() else { throw HelperError.invalid("window_scroll requires 'x' and 'y' (screen points)") }
    let dx = try p.double("dx") ?? 0
    let dy = try p.double("dy") ?? 0
    guard abs(dx) <= 1000, abs(dy) <= 1000, dx != 0 || dy != 0 else { throw HelperError.invalid("give dx and/or dy in lines (up to 1000)") }
    let route = try p.string("route") ?? "auto"
    guard ["auto", "scroll_bar", "wheel"].contains(route) else { throw HelperError.invalid("route must be 'auto', 'scroll_bar' or 'wheel'") }
    var r: [String: Any] = ["x": r2(pt.x), "y": r2(pt.y), "dx": dx, "dy": dy]

    if route != "wheel", let hit = windowElement(win, at: pt), let area = scrollArea(around: hit) {
        var moves: [BarMove] = []
        var all = true
        if dy != 0 { if let m = barMove(area, vertical: true, lines: dy) { moves.append(m) } else { all = false } }
        if dx != 0 { if let m = barMove(area, vertical: false, lines: dx) { moves.append(m) } else { all = false } }
        if all {
            var verified = true
            for move in moves where move.to != move.from {
                guard AXUIElementSetAttributeValue(move.bar, kAXValueAttribute as CFString, NSNumber(value: move.to)) == .success else {
                    throw HelperError("uncertain", "the scroll bar did not take its new place; look before scrolling again")
                }
                let after = (axAttr(move.bar, kAXValueAttribute) as? NSNumber)?.doubleValue
                if after == nil || abs(after! - move.to) > 0.02 { verified = false }
            }
            r["route"] = "scroll_bar"
            r["verified"] = verified
            r["at_end"] = moves.allSatisfy { $0.to == $0.from }
            return r
        }
    }
    if route == "scroll_bar" { throw HelperError("unsupported", "nothing at that point scrolls through a scroll bar") }
    guard ProcessInput.canAim else { throw HelperError("unsupported", "this macOS takes no wheel events for one window") }
    if try p.bool("clicks") ?? false {
        // one line-unit wheel event per line, as a mouse wheel's clicks
        let steps = Int(max(abs(dx), abs(dy)).rounded())
        let sx = dx > 0 ? 1 : dx < 0 ? -1 : 0, sy = dy > 0 ? 1 : dy < 0 ? -1 : 0
        let nx = Int(abs(dx).rounded()), ny = Int(abs(dy).rounded())
        for i in 0..<steps {
            guard let e = CGEvent(scrollWheelEvent2Source: ProcessInput.source, units: .line, wheelCount: 2,
                                  wheel1: Int32(i < ny ? -sy : 0), wheel2: Int32(i < nx ? -sx : 0), wheel3: 0) else {
                throw HelperError.failed("could not create scroll event")
            }
            e.location = pt
            ProcessInput.aim(e, window: win.id, at: pt, bounds: win.bounds)
            ProcessInput.post(e, to: win.pid)
            if i < steps - 1 { sleepMs(15) }
        }
        r["units"] = "lines"
    } else {
        // one wheel event, in points: the same distance the scroll bar route moves
        guard let e = CGEvent(scrollWheelEvent2Source: ProcessInput.source, units: .pixel, wheelCount: 2,
                              wheel1: Int32((-dy * scrollLinePoints).rounded()), wheel2: Int32((-dx * scrollLinePoints).rounded()), wheel3: 0) else {
            throw HelperError.failed("could not create scroll event")
        }
        e.location = pt
        ProcessInput.aim(e, window: win.id, at: pt, bounds: win.bounds)
        ProcessInput.post(e, to: win.pid)
    }
    r["route"] = "process_events"
    r["transport"] = ProcessInput.transport
    return r
}
