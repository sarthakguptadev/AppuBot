import Foundation
import IOKit
import IOKit.hid
import HeyAppuCore

/// `appubot-helper notch-taps`: prints `{"event":"notchTap"}` each time a finger taps the camera housing, until stdin
/// closes. Reads only the Mac's own light, motion and lid sensors (`NotchTapDetector`); a Mac without them ends it
/// with `{"event":"notchTapsUnavailable"}`. `appubot-helper notch-taps calibrate` finds the sensitivity to use instead
/// (`NotchCalibration`): it prints each step and the result, and ends.
final class NotchTaps {
    private enum Sensor: Int { case motion = 3, light = 4, rotation = 9, lid = 138 }
    /// µs between reports: the light's shortest, and 200 a second for motion, enough to feel a finger land
    private static let every: [Sensor: Int] = [.motion: 5000, .rotation: 5000, .light: 100_000]

    private final class Reader {
        let sensor: Sensor
        unowned let taps: NotchTaps
        let report = UnsafeMutablePointer<UInt8>.allocate(capacity: 256)
        init(_ sensor: Sensor, _ taps: NotchTaps) { self.sensor = sensor; self.taps = taps }
    }

    private var detector: NotchTapDetector
    private var calibration: NotchCalibration?
    private var open: [IOHIDDevice] = []
    private var readers: [Reader] = []
    private var lid: IOHIDDevice?
    /// how often each sensor reported before
    private var paceWas: [Sensor: Int] = [:]
    private var timers: [Timer] = []

    private init(_ sensitivity: NotchTapDetector.Sensitivity, calibrating: Bool) {
        detector = NotchTapDetector(sensitivity)
        if calibrating { calibration = NotchCalibration() }
    }

    static func run(_ sensitivity: NotchTapDetector.Sensitivity, calibrating: Bool = false) -> Never {
        let taps = NotchTaps(sensitivity, calibrating: calibrating)
        guard taps.start() else {
            taps.putBack()
            print("{\"event\":\"notchTapsUnavailable\"}")
            exit(0)
        }
        if !calibrating { print("{\"event\":\"notchTapsReady\"}") }
        Thread.detachNewThread {
            while readLine() != nil {}
            DispatchQueue.main.async { taps.finish() }
        }
        for sig in [SIGTERM, SIGINT, SIGHUP] {
            signal(sig, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
            source.setEventHandler { taps.finish() }
            source.resume()
            taps.signals.append(source)
        }
        CFRunLoopRun()
        exit(0)
    }
    private var signals: [DispatchSourceSignal] = []

    private func finish() {
        putBack()
        exit(0)
    }

    /// The sensors report as often as they did before: motion stops, if nothing had asked for it. The light is the
    /// system's too (the screen's brightness), so it is never stopped.
    private func putBack() {
        for (sensor, was) in paceWas where was > 0 || sensor != .light {
            each("AppleSPUHIDDriver") { if isDriver($0, of: sensor) { write(was, $0) } }
        }
    }

    private func start() -> Bool {
        askForReports()
        each("AppleSPUHIDDevice") { service in
            let page = number(service, "PrimaryUsagePage")
            guard let sensor = Sensor(rawValue: number(service, "PrimaryUsage") ?? -1), page == (sensor == .lid ? 0x20 : 0xFF00),
                  let device = IOHIDDeviceCreate(nil, service), IOHIDDeviceOpen(device, IOOptionBits(kIOHIDOptionsTypeNone)) == kIOReturnSuccess
            else { return }
            open.append(device)
            if sensor == .lid { lid = device; return }
            let reader = Reader(sensor, self)
            readers.append(reader)
            IOHIDDeviceRegisterInputReportCallback(device, reader.report, 256, { context, _, _, _, _, bytes, length in
                let reader = Unmanaged<Reader>.fromOpaque(context!).takeUnretainedValue()
                reader.taps.read(reader.sensor, bytes, length)
            }, Unmanaged.passUnretained(reader).toOpaque())
            IOHIDDeviceScheduleWithRunLoop(device, CFRunLoopGetMain(), CFRunLoopMode.defaultMode.rawValue)
        }
        guard Set(readers.map(\.sensor)) == [.motion, .rotation, .light] else { return false }
        timers = [
            Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [unowned self] _ in readLid() },
            // sleep, or another app that used the sensors, puts their pace back
            Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [unowned self] _ in askForReports() },
        ]
        if calibration != nil {
            timers.append(Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [unowned self] _ in
                say(calibration!.tick(ProcessInfo.processInfo.systemUptime))
            })
        }
        return true
    }

    private func say(_ events: [NotchCalibration.Event]) {
        for event in events {
            let what: String
            var over = false
            switch event {
            case .still: what = "\"step\":\"still\""
            case .taps(let done, let next): what = "\"step\":\"taps\",\"done\":\(done),\"next\":\(next)"
            case .passes(let done, let next): what = "\"step\":\"passes\",\"done\":\(done),\"next\":\(next)"
            case .picked(let sensitivity): what = "\"picked\":\"\(sensitivity.rawValue)\""; over = true
            case .failed(let why): what = "\"failed\":\"\(why.rawValue)\""; over = true
            }
            print("{\"event\":\"notchCalibration\",\(what)}")
            if over { finish() }
        }
    }

    private func read(_ sensor: Sensor, _ bytes: UnsafeMutablePointer<UInt8>, _ length: CFIndex) {
        func word(_ at: Int) -> UInt32 { (0..<4).reduce(0) { $0 | UInt32(bytes[at + $1]) << (8 * UInt32($1)) } }
        let now = ProcessInfo.processInfo.systemUptime
        if sensor == .light {
            guard length >= 44 else { return }
            let lux = Double(Float(bitPattern: word(40)))
            if calibration != nil { say(calibration!.light(lux, at: now)); return }
            guard detector.light(lux, at: now) else { return }
            print("{\"event\":\"notchTap\"}")
            return
        }
        guard length >= 18 else { return }
        let v = [6, 10, 14].map { Double(Int32(bitPattern: word($0))) / 65536 }
        if calibration != nil {
            say(sensor == .motion ? calibration!.moved(v[0], v[1], v[2], at: now) : calibration!.rotated(v[0], v[1], v[2], at: now))
            return
        }
        if sensor == .motion { detector.moved(v[0], v[1], v[2], at: now) } else { detector.rotated(v[0], v[1], v[2], at: now) }
    }

    private func readLid() {
        guard let lid else { return }
        var bytes = [UInt8](repeating: 0, count: 8)
        var length = bytes.count
        guard IOHIDDeviceGetReport(lid, kIOHIDReportTypeFeature, 1, &bytes, &length) == kIOReturnSuccess, length >= 3 else { return }
        let degrees = Double(UInt16(bytes[1]) | UInt16(bytes[2]) << 8), now = ProcessInfo.processInfo.systemUptime
        if calibration != nil { say(calibration!.lidAngle(degrees, at: now)) } else { detector.lidAngle(degrees, at: now) }
    }

    private func askForReports() {
        for (sensor, interval) in Self.every { setInterval(sensor, interval) }
    }

    private func setInterval(_ sensor: Sensor, _ interval: Int) {
        each("AppleSPUHIDDriver") { service in
            guard isDriver(service, of: sensor) else { return }
            let now = number(service, "ReportInterval") ?? 0
            if paceWas[sensor] == nil { paceWas[sensor] = now }
            // the light reads a little under what it was asked for; faster than this is left as it is
            if now > 0, now <= interval, timers.isEmpty == false, sensor == .light { return }
            write(interval, service)
        }
    }

    private func isDriver(_ service: io_service_t, of sensor: Sensor) -> Bool {
        number(service, "PrimaryUsagePage") == 0xFF00 && number(service, "PrimaryUsage") == sensor.rawValue
    }

    private func write(_ interval: Int, _ service: io_service_t) {
        IORegistryEntrySetCFProperty(service, "ReportInterval" as CFString, interval as CFNumber)
    }

    private func each(_ name: String, _ body: (io_service_t) -> Void) {
        var services: io_iterator_t = 0
        guard IOServiceGetMatchingServices(kIOMainPortDefault, IOServiceMatching(name), &services) == KERN_SUCCESS else { return }
        defer { IOObjectRelease(services) }
        while case let service = IOIteratorNext(services), service != 0 {
            body(service)
            IOObjectRelease(service)
        }
    }

    private func number(_ service: io_service_t, _ key: String) -> Int? {
        IORegistryEntryCreateCFProperty(service, key as CFString, nil, 0)?.takeRetainedValue() as? Int
    }
}
