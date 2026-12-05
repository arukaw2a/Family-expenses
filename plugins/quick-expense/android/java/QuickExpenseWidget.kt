package app.familyexpenses.mobile

import android.app.Activity
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.SizeF
import android.view.View
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.RemoteViews
import android.widget.Spinner
import java.util.Locale

private val categoryIds = listOf("groceries", "home", "transport", "leisure", "other")
private val categoryLabels = listOf(
    R.string.quick_groceries, R.string.quick_home, R.string.quick_transport, R.string.quick_leisure, R.string.quick_other
)
private val defaultCategories = listOf("groceries", "transport")
private const val WIDE_WIDTH = 220
private const val WIDE_HEIGHT = 96

internal fun ukrainianContext(base: Context): Context {
    val locale = Locale.forLanguageTag("uk-UA")
    Locale.setDefault(locale)
    val configuration = Configuration(base.resources.configuration)
    configuration.setLocale(locale)
    return base.createConfigurationContext(configuration)
}

private fun categoryKey(id: Int, slot: Int) = "$id.category.$slot"
private fun preferences(context: Context) = context.getSharedPreferences("quick_expense_widgets", Context.MODE_PRIVATE)

private fun selectedCategories(context: Context, id: Int): List<String> =
    defaultCategories.mapIndexed { slot, fallback ->
        preferences(context).getString(categoryKey(id, slot), fallback)?.takeIf(categoryIds::contains) ?: fallback
    }

class QuickExpenseWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        ids.forEach { render(context, manager, it, manager.getAppWidgetOptions(it)) }
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
        render(context, manager, id, options)
    }

    override fun onDeleted(context: Context, ids: IntArray) {
        val editor = preferences(context).edit()
        ids.forEach { id -> defaultCategories.indices.forEach { slot -> editor.remove(categoryKey(id, slot)) } }
        editor.apply()
    }

    companion object {
        internal fun render(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
            val selected = selectedCategories(context, id)
            val small = layout(context, id, R.layout.quick_expense_small, null)
            val medium = layout(context, id, R.layout.quick_expense_medium, selected)
            val views = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                RemoteViews(
                    mapOf(SizeF(118f, 64f) to small, SizeF(WIDE_WIDTH.toFloat(), WIDE_HEIGHT.toFloat()) to medium)
                )
            } else {
                val wide = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH) >= WIDE_WIDTH
                val tall = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT) >= WIDE_HEIGHT
                if (wide && tall) medium else small
            }
            manager.updateAppWidget(id, views)
        }

        private fun layout(context: Context, id: Int, layout: Int, selected: List<String>?): RemoteViews {
            val views = RemoteViews(context.packageName, layout)
            views.setOnClickPendingIntent(R.id.quick_expense_main, click(context, id, 0, null))
            selected?.forEachIndexed { index, category ->
                val button = if (index == 0) R.id.quick_expense_first else R.id.quick_expense_second
                views.setTextViewText(button, context.getString(categoryLabels[categoryIds.indexOf(category)]))
                views.setOnClickPendingIntent(button, click(context, id, index + 1, category))
            }
            return views
        }

        private fun click(context: Context, id: Int, slot: Int, category: String?): PendingIntent {
            val uri = Uri.parse("familyexpenses://expense/new").buildUpon()
            if (category != null) uri.appendQueryParameter("category", category)
            val intent = Intent(Intent.ACTION_VIEW, uri.build(), context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            return PendingIntent.getActivity(context, id * 3 + slot, intent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
    }
}

class QuickExpenseWidgetSettings : Activity() {
    override fun attachBaseContext(base: Context) {
        super.attachBaseContext(ukrainianContext(base))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        val result = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
        setResult(RESULT_CANCELED, result)
        val manager = AppWidgetManager.getInstance(this)
        if (manager.getAppWidgetInfo(id)?.provider != ComponentName(this, QuickExpenseWidget::class.java)) {
            finish()
            return
        }

        setContentView(R.layout.quick_expense_settings)
        val selected = selectedCategories(this, id)
        val labels = categoryLabels.map { getString(it) }
        val first = findViewById<Spinner>(R.id.quick_expense_pick_first)
        val second = findViewById<Spinner>(R.id.quick_expense_pick_second)
        listOf(first, second).forEachIndexed { index, spinner ->
            spinner.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, labels)
            spinner.setSelection(categoryIds.indexOf(selected[index]))
        }

        findViewById<Button>(R.id.quick_expense_save).setOnClickListener {
            val editor = preferences(this).edit()
            listOf(first, second).forEachIndexed { index, spinner ->
                editor.putString(categoryKey(id, index), categoryIds[spinner.selectedItemPosition])
            }
            editor.apply()
            QuickExpenseWidget.render(this, manager, id, manager.getAppWidgetOptions(id))
            setResult(RESULT_OK, result)
            finish()
        }
        findViewById<View>(R.id.quick_expense_cancel).setOnClickListener { finish() }
    }
}
