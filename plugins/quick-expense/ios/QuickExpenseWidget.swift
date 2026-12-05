import Intents
import SwiftUI
import WidgetKit
import UIKit

private let widgetGreen = Color(uiColor: UIColor { traits in
    traits.userInterfaceStyle == .dark
        ? UIColor(red: 20 / 255, green: 37 / 255, blue: 30 / 255, alpha: 1)
        : UIColor(red: 34 / 255, green: 98 / 255, blue: 84 / 255, alpha: 1)
})
private let widgetMint = Color(red: 220 / 255, green: 238 / 255, blue: 226 / 255)
private let widgetInk = Color(red: 23 / 255, green: 32 / 255, blue: 31 / 255)
private let addExpense = URL(string: "familyexpenses://expense/new")!

private enum ExpenseCategory: String {
    case groceries, home, transport, leisure, other

    init(_ category: WidgetExpenseCategory, fallback: Self) {
        switch category {
        case .groceries: self = .groceries
        case .home: self = .home
        case .transport: self = .transport
        case .leisure: self = .leisure
        case .other: self = .other
        default: self = fallback
        }
    }

    var title: String {
        switch self {
        case .groceries: return "Продукти"
        case .home: return "Дім"
        case .transport: return "Транспорт"
        case .leisure: return "Дозвілля"
        case .other: return "Інше"
        }
    }

    var url: URL {
        var link = URLComponents(url: addExpense, resolvingAgainstBaseURL: false)!
        link.queryItems = [URLQueryItem(name: "category", value: rawValue)]
        return link.url!
    }
}

private struct QuickExpenseEntry: TimelineEntry {
    var date = Date()
    var first: ExpenseCategory = .groceries
    var second: ExpenseCategory = .transport
}

private struct SmallProvider: TimelineProvider {
    func placeholder(in context: Context) -> QuickExpenseEntry { QuickExpenseEntry() }
    func getSnapshot(in context: Context, completion: @escaping (QuickExpenseEntry) -> Void) {
        completion(QuickExpenseEntry())
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<QuickExpenseEntry>) -> Void) {
        completion(Timeline(entries: [QuickExpenseEntry()], policy: .never))
    }
}

private struct CategoriesProvider: IntentTimelineProvider {
    func placeholder(in context: Context) -> QuickExpenseEntry { QuickExpenseEntry() }
    func getSnapshot(for configuration: QuickExpenseSelectionIntent, in context: Context,
                     completion: @escaping (QuickExpenseEntry) -> Void) {
        completion(entry(configuration))
    }
    func getTimeline(for configuration: QuickExpenseSelectionIntent, in context: Context,
                     completion: @escaping (Timeline<QuickExpenseEntry>) -> Void) {
        completion(Timeline(entries: [entry(configuration)], policy: .never))
    }

    private func entry(_ configuration: QuickExpenseSelectionIntent) -> QuickExpenseEntry {
        QuickExpenseEntry(first: ExpenseCategory(configuration.firstCategory, fallback: .groceries),
                          second: ExpenseCategory(configuration.secondCategory, fallback: .transport))
    }
}

private struct QuickExpenseView: View {
    var categories: QuickExpenseEntry?

    var body: some View {
        if #available(iOSApplicationExtension 17.0, *) {
            content.containerBackground(widgetGreen, for: .widget)
        } else {
            content.padding(14).background(widgetGreen)
        }
    }

    private var content: some View {
        VStack(spacing: 8) {
            if let categories {
                Link(destination: addExpense) { title }
                HStack(spacing: 8) {
                    shortcut(categories.first)
                    shortcut(categories.second)
                }
            } else {
                Image(systemName: "plus.circle.fill").font(.title2).accessibilityHidden(true)
                title
            }
        }
        .foregroundStyle(widgetMint)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .widgetURL(addExpense)
    }

    private var title: some View {
        Text("Записати витрату")
            .font(.headline)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
    }

    private func shortcut(_ category: ExpenseCategory) -> some View {
        Link(destination: category.url) {
            Text(category.title)
                .font(.subheadline.weight(.semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .foregroundStyle(widgetInk)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(widgetMint, in: RoundedRectangle(cornerRadius: 14))
        }
    }
}

private struct QuickExpenseSmall: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "QuickExpense", provider: SmallProvider()) { _ in
            QuickExpenseView()
        }
        .configurationDisplayName("Записати витрату")
        .description("Відкрийте форму витрати з домашнього екрана.")
        .supportedFamilies([.systemSmall])
    }
}

private struct QuickExpenseCategories: Widget {
    var body: some WidgetConfiguration {
        IntentConfiguration(kind: "QuickExpenseCategories", intent: QuickExpenseSelectionIntent.self,
                            provider: CategoriesProvider()) { entry in
            QuickExpenseView(categories: entry)
        }
        .configurationDisplayName("Записати витрату за категорією")
        .description("Виберіть дві категорії для швидкого запису.")
        .supportedFamilies([.systemMedium])
    }
}

@main
struct QuickExpenseWidgetBundle: WidgetBundle {
    var body: some Widget {
        QuickExpenseSmall()
        QuickExpenseCategories()
    }
}
