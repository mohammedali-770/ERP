/**
 * The how-to guides, one per screen (help.ts). Written for this console's screens in plain words,
 * English then Arabic. The Arabic awaits a native speaker's review, as every new console string
 * does. Keep each guide short: what the screen is for, three or four steps, and tips only where a
 * rule would otherwise surprise someone.
 */
import type { HelpTopic } from './help.ts';

export const HELP: Readonly<Record<string, HelpTopic>> = {
  home: {
    what: ['The launcher: every application you may open, your favourite and recent screens, and what is waiting for you.',
      'الواجهة الرئيسية: كل التطبيقات التي يمكنك فتحها، وشاشاتك المفضلة والأخيرة، وما ينتظرك.'],
    steps: [
      ['Pick an **application** tile to open its first screen; its other screens are the tabs under the top bar.', 'اختر **تطبيقًا** لفتح أول شاشاته؛ وبقية شاشاته هي التبويبات تحت الشريط العلوي.'],
      ['Or type in the **search box** to find an application or a screen by name, then press Enter.', 'أو اكتب في **مربع البحث** للعثور على تطبيق أو شاشة بالاسم، ثم اضغط Enter.'],
      ['Star a screen with **Add to favourites** on it, and it appears here for next time.', 'ميّز أي شاشة بـ**أضف إلى المفضلة** لتظهر هنا في المرة القادمة.'],
    ],
    tips: [
      ['**Ctrl K** opens the screen search from anywhere.', '**Ctrl K** يفتح البحث عن الشاشات من أي مكان.'],
      ['The place picker in the top bar sets where you are working; most screens show only that place.', 'منتقي المكان في الشريط العلوي يحدد أين تعمل؛ ومعظم الشاشات تعرض ذلك المكان فقط.'],
    ],
  },
  notifications: {
    what: ['Your bell: what happened that you need to know, newest first.', 'الجرس: ما حدث ويهمك معرفته، الأحدث أولًا.'],
    steps: [
      ['Open a line to go to what it is about; it is marked read once it opens.', 'افتح أي سطر للذهاب إلى موضوعه؛ ويُعلَّم كمقروء عند فتحه.'],
      ['**Mark all read** marks only the lines listed, so one that arrives meanwhile stays unread.', '**تعليم الكل كمقروء** يعلّم الأسطر المعروضة فقط، فما يصل أثناء ذلك يبقى غير مقروء.'],
    ],
    tips: [['The bell checks again every 20 seconds while this tab is in front and you are not typing.', 'يتحقق الجرس مجددًا كل 20 ثانية ما دامت هذه النافذة في المقدمة ولا تكتب.']],
  },
  messages: {
    what: ['Conversations with people or a team.', 'محادثات مع أشخاص أو فريق.'],
    steps: [
      ['Start a **new conversation** with people, or with a team.', 'ابدأ **محادثة جديدة** مع أشخاص أو مع فريق.'],
      ['Open a conversation to read it and reply; opening it marks it read.', 'افتح المحادثة لقراءتها والرد؛ وفتحها يعلّمها كمقروءة.'],
    ],
    tips: [['A message cannot be changed once sent: send a second one to correct it.', 'لا يمكن تعديل الرسالة بعد إرسالها: أرسل رسالة ثانية للتصحيح.']],
  },
  requests: {
    what: ['Things asked of someone, followed until they are done.', 'أمور مطلوبة من شخص، تُتابَع حتى تُنجَز.'],
    steps: [
      ['Raise a **new request**, name who should do it and, if you like, a day it is due.', 'أنشئ **طلبًا جديدًا**، وحدّد من ينفّذه، ويمكنك تحديد يوم استحقاق.'],
      ['Whoever owns it marks it **done**; whoever raised it can **reopen** or **cancel** it.', 'من كُلّف به يعلّمه **منجزًا**؛ ومن أنشأه يمكنه **إعادة فتحه** أو **إلغاؤه**.'],
      ['Either side can hand it on to someone else or change its due day while it is open.', 'يمكن لأي من الطرفين تحويله لشخص آخر أو تغيير موعده ما دام مفتوحًا.'],
    ],
    tips: [['**Ask someone about this screen**, on any screen, starts a request that links back to it.', '**اسأل أحدًا عن هذه الشاشة** في أي شاشة يبدأ طلبًا مرتبطًا بها.']],
  },
  calendar: {
    what: ['Meetings and dates, yours and the ones you are invited to.', 'الاجتماعات والمواعيد، مواعيدك والتي دُعيت إليها.'],
    steps: [
      ['Add an entry: all day, or from a time to a time, with a place and notes if you like.', 'أضف موعدًا: طوال اليوم أو من وقت إلى وقت، مع مكان وملاحظات إن شئت.'],
      ['Invite people or share it with a team; those invited answer yes or no.', 'ادعُ أشخاصًا أو شاركه مع فريق؛ ويجيب المدعوون بنعم أو لا.'],
      ['Only who made an entry changes, invites to or cancels it.', 'لا يعدّل الموعد أو يدعو إليه أو يلغيه إلا من أنشأه.'],
    ],
  },
  branch_orders: {
    what: ['A branch orders from the warehouse or factory that supplies it, and receives what was sent.', 'الفرع يطلب من المستودع أو المصنع الذي يورّد له، ويستلم ما أُرسل.'],
    steps: [
      ['At the branch, **place an order**: pick items and quantities.', 'في الفرع، **أنشئ طلبًا**: اختر الأصناف والكميات.'],
      ['The supplier side **approves** (changing lines if needed) or **rejects** it, then **sends** it.', 'جهة التوريد **توافق** عليه (مع تعديل الأسطر إن لزم) أو **ترفضه**، ثم **ترسله**.'],
      ['When it arrives, the branch **receives** it, saying what was short or damaged.', 'عند الوصول، **يستلمه** الفرع مع ذكر النواقص أو التالف.'],
    ],
    tips: [
      ['Each line is priced at the transfer price when the order was placed.', 'كل سطر يُسعَّر بسعر التحويل لحظة إنشاء الطلب.'],
      ['Acting at the branch asks for the phone\'s position, to confirm you are there; it is never kept.', 'العمل في الفرع يطلب موقع الهاتف للتأكد من وجودك هناك؛ ولا يُحفظ أبدًا.'],
    ],
  },
  deliveries: {
    what: ['Who drives which order, and each driver\'s usual route.', 'من يوصل أي طلب، والمسار المعتاد لكل سائق.'],
    steps: [
      ['Assign a sent order to a driver for a day, with its stop number.', 'أسند طلبًا مرسلًا لسائق في يوم محدد مع رقم المحطة.'],
      ['Set a driver\'s **usual route**: the branches in the order they are visited.', 'حدّد **المسار المعتاد** للسائق: الفروع بترتيب زيارتها.'],
      ['Print the **picking sheet** for the day\'s loading.', 'اطبع **ورقة التجهيز** لتحميل اليوم.'],
    ],
  },
  my_deliveries: {
    what: ['A driver\'s own stops for the day.', 'محطات السائق لليوم.'],
    steps: [
      ['Mark an order **Loaded** when it is on the vehicle.', 'علّم الطلب **محمّل** عندما يكون في المركبة.'],
      ['At the branch, mark it **Delivered**; your phone\'s position confirms you are there and is not kept.', 'في الفرع، علّمه **تم التسليم**؛ موقع هاتفك يؤكد وجودك ولا يُحفظ.'],
    ],
  },
  current_stock: {
    what: ['What is held where you are working, item by item.', 'المخزون الموجود في مكان عملك، صنفًا صنفًا.'],
    steps: [
      ['Open an item to see its movements, lots and expiry dates.', 'افتح أي صنف لرؤية حركاته ودفعاته وتواريخ انتهائه.'],
      ['Record a **count**, an **adjustment** or a **write-off** when stock differs from the book.', 'سجّل **جردًا** أو **تسوية** أو **إتلافًا** عندما يختلف المخزون عن الدفتر.'],
      ['Load **opening stock** from a file once, when a place starts using the system.', 'حمّل **المخزون الافتتاحي** من ملف مرة واحدة عند بدء استخدام المكان للنظام.'],
    ],
    tips: [
      ['Nothing is ever deleted: a mistake is corrected by a reversal that says why.', 'لا يُحذف شيء أبدًا: يُصحَّح الخطأ بعكس الحركة مع ذكر السبب.'],
      ['Stock may go **below zero**: the movement is saved with a warning, and the bell tells you and everyone who reads that stock. Count or put it right soon.', 'يمكن أن ينزل المخزون **تحت الصفر**: تُحفظ الحركة مع تنبيه، ويُبلغك الجرس ويُبلغ كل من يقرأ ذلك المخزون. قم بالجرد أو صحّحها قريبًا.'],
    ],
  },
  stock_day: {
    what: ['One day of stock: what was held at the start, what moved by kind, and the balance at the end.', 'يوم واحد من المخزون: الرصيد في البداية، والحركات حسب النوع، والرصيد في النهاية.'],
    steps: [['Pick the day; the sheet is read from the stock records, never typed.', 'اختر اليوم؛ الورقة تُقرأ من سجلات المخزون ولا تُكتب يدويًا.']],
  },
  stock_alerts: {
    what: ['The lowest each item should fall to here, and which are at or under it.', 'الحد الأدنى لكل صنف هنا، والأصناف التي وصلت إليه أو أقل.'],
    steps: [
      ['Set or clear an item\'s **minimum**.', 'حدّد **الحد الأدنى** لصنف أو امسحه.'],
      ['When stock falls to it, the bell tells whoever reads this place\'s stock, once per drop.', 'عندما ينخفض المخزون إليه، يُنبَّه الجرس كل من يقرأ مخزون هذا المكان، مرة لكل انخفاض.'],
    ],
  },
  costing: {
    what: ['What the stock here is worth, and each item\'s cost.', 'قيمة المخزون هنا، وتكلفة كل صنف.'],
    steps: [
      ['Read the value by item; open one for its cost card.', 'اقرأ القيمة حسب الصنف؛ وافتح أي صنف لبطاقة تكلفته.'],
      ['Set a cost where an item has none, in riyals per pack.', 'حدّد تكلفة لصنف ليست له تكلفة، بالريال لكل عبوة.'],
    ],
    tips: [['Stock with no cost counts at nothing, and the screen says so.', 'المخزون بلا تكلفة يُحسب بصفر، والشاشة توضّح ذلك.']],
  },
  branch_closings: {
    what: ['Each branch\'s closing time, which ends its business day.', 'وقت إغلاق كل فرع، الذي ينهي يوم عمله.'],
    steps: [
      ['Set a branch\'s **closing time**; after midnight means the next morning.', 'حدّد **وقت إغلاق** الفرع؛ بعد منتصف الليل يعني صباح اليوم التالي.'],
      ['Record the **closing count** within six hours of closing.', 'سجّل **جرد الإغلاق** خلال ست ساعات من الإغلاق.'],
    ],
  },
  branch_transfers: {
    what: ['Stock sent from one branch to another.', 'مخزون يُرسل من فرع إلى آخر.'],
    steps: [
      ['The sending branch records what it sends; it leaves at once.', 'الفرع المرسل يسجّل ما يرسله؛ ويخرج من مخزونه فورًا.'],
      ['The receiving branch confirms what arrived; anything not confirmed goes back to the sender.', 'الفرع المستلم يؤكد ما وصل؛ وما لا يُؤكَّد يعود للمرسل.'],
    ],
  },
  branch_usage: {
    what: ['What a branch used each day, worked out between closing counts.', 'ما استهلكه الفرع كل يوم، محسوبًا بين جرودات الإغلاق.'],
    steps: [['Pick the days to read; a negative figure means more was counted than the book held.', 'اختر الأيام؛ والرقم السالب يعني أن الجرد أكثر مما في الدفتر.']],
  },
  purchase_orders: {
    what: ['Orders to suppliers, from raising to receiving.', 'طلبات الشراء من الموردين، من الإنشاء حتى الاستلام.'],
    steps: [
      ['**Raise an order** for a supplier: items, packs, quantities and prices.', '**أنشئ طلب شراء** لمورد: الأصناف والعبوات والكميات والأسعار.'],
      ['Someone else **approves** or **rejects** it, unless it is within the approval limit.', 'يوافق عليه أو يرفضه شخص آخر، ما لم يكن ضمن حد الموافقة.'],
      ['When goods arrive, **receive** them line by line, with the expiry on the label where the item has one.', 'عند وصول البضاعة، **استلمها** سطرًا سطرًا، مع تاريخ الانتهاء المدوّن إن وُجد.'],
    ],
    tips: [['**Suggested** shows what to order, worked out from stock and minimums.', '**المقترح** يعرض ما يُطلب، محسوبًا من المخزون والحدود الدنيا.']],
  },
  suppliers: {
    what: ['The suppliers you buy from, and what each supplies.', 'الموردون الذين تشتري منهم، وما يورّده كل منهم.'],
    steps: [
      ['Add a supplier, or **bulk upload** many from a file.', 'أضف موردًا، أو استخدم **رفع جماعي** لعدة موردين من ملف.'],
      ['Open a supplier to add the items it supplies, each in its pack.', 'افتح المورد لإضافة الأصناف التي يورّدها، كل صنف بعبوته.'],
    ],
    tips: [['A supplier is retired, never deleted.', 'المورد يُوقف ولا يُحذف أبدًا.']],
  },
  cash_purchases: {
    what: ['Goods bought for cash, without an order.', 'مشتريات نقدية بدون طلب شراء.'],
    steps: [
      ['Record what was bought, what was paid and whether the slip showed VAT.', 'سجّل ما اشتُري وما دُفع، وهل الإيصال يتضمن ضريبة القيمة المضافة.'],
      ['It goes into stock at once; a mistake is reversed, not edited.', 'يدخل المخزون فورًا؛ والخطأ يُعكس ولا يُعدَّل.'],
    ],
  },
  supplier_invoices: {
    what: ['Supplier invoices, checked against what was ordered and received.', 'فواتير الموردين، مطابقة مع ما طُلب وما استُلم.'],
    steps: [
      ['Record the invoice against its order: number, day, lines and VAT as printed.', 'سجّل الفاتورة على طلبها: الرقم واليوم والأسطر والضريبة كما هي مطبوعة.'],
      ['A matching invoice is accepted; a difference waits for someone else to approve or reject it.', 'الفاتورة المطابقة تُقبل؛ والفرق ينتظر موافقة أو رفض شخص آخر.'],
      ['Add a scanned copy of the paper if you have one.', 'أضف نسخة ممسوحة من الورقة إن وُجدت.'],
    ],
  },
  purchase_limits: {
    what: ['The amount, before VAT, under which an order here needs no approval.', 'المبلغ قبل الضريبة الذي لا يحتاج الطلب دونه إلى موافقة هنا.'],
    steps: [['Set or clear the limit for the place you are working at.', 'حدّد الحد للمكان الذي تعمل فيه أو امسحه.']],
    tips: [['Orders to **one supplier on one day** count together, pending or approved, so splitting an order does not get round the limit.',
      'تُحتسب أوامر **مورد واحد في يوم واحد** معًا، المعلّقة والمعتمدة، فتقسيم الأمر لا يتجاوز الحد.']],
  },
  production: {
    what: ['Recipes, and the batches the factory makes from them.', 'الوصفات، والدفعات التي يصنعها المصنع منها.'],
    steps: [
      ['**Edit a recipe** on its page: change what goes into it and save. The recipe before is kept under **Earlier versions**, so past batches keep what they were made by.', '**عدّل الوصفة** من صفحتها: غيّر ما يدخل فيها ثم احفظ. تُحفظ الوصفة السابقة تحت **النسخ السابقة**، فتحتفظ الدفعات السابقة بما صُنعت به.'],
      ['Record a **batch**: it starts from the recipe in force and you enter what was really used.', 'سجّل **دفعة**: تبدأ من الوصفة السارية وتُدخل ما استُخدم فعليًا.'],
      ['Read the **plan** and the batches made.', 'اقرأ **الخطة** والدفعات المصنوعة.'],
    ],
  },
  till_sales: {
    what: ['Sales from the branches\' tills, day by day.', 'مبيعات أجهزة الكاشير في الفروع، يومًا بيوم.'],
    steps: [
      ['**Import** a till file and match each branch name in it, or leave it out on purpose.', '**استورد** ملف الكاشير وطابق كل اسم فرع فيه، أو استبعده عمدًا.'],
      ['Map each till **product** to the items it uses.', 'اربط كل **منتج** في الكاشير بالأصناف التي يستخدمها.'],
    ],
    tips: [
      ['Importing a day again replaces it; nothing is added twice.', 'استيراد اليوم مرة أخرى يستبدله؛ ولا يُضاف شيء مرتين.'],
      ['Once Lazywait is connected, its menu adds each new product here every night, with its **menu price**, so it can be mapped before its first sale.', 'بعد ربط ليزي ويت، تضيف قائمته كل منتج جديد هنا كل ليلة مع **سعره في القائمة**، ليُربط قبل أول بيع له.'],
    ],
  },
  payment_requests: {
    what: ['Asking for a payment and getting it approved, then marked paid.', 'طلب الدفع والموافقة عليه، ثم تعليمه كمدفوع.'],
    steps: [
      ['**Raise a request** for an invoice, or for a cost with no invoice, with its category and cost centre.', '**أنشئ طلب دفع** لفاتورة، أو لمصروف بدون فاتورة، مع التصنيف ومركز التكلفة.'],
      ['Someone who did not raise it **approves** or **rejects** it.', 'يوافق عليه أو يرفضه شخص غير الذي أنشأه.'],
      ['Once paid outside the system, **mark it paid** with the day, the way and the reference.', 'بعد الدفع خارج النظام، **علّمه كمدفوع** مع اليوم والطريقة والمرجع.'],
    ],
    tips: [
      ['While a request waits, you can **split it across cost centres** by percentage or amount; each budget counts only its own part.', 'ما دام الطلب بانتظار الاعتماد، يمكنك **توزيعه على مراكز التكلفة** بالنسبة أو بالمبلغ؛ وتحسب كل ميزانية جزأها فقط.'],
      ['On **Expense categories and cost centres**, **Import from a file** takes your cost centre list as a CSV: new codes are added, changed names renamed, and a file with any wrong line saves nothing.', 'في **فئات المصروفات ومراكز التكلفة**، يأخذ **استيراد من ملف** قائمة مراكز التكلفة كملف CSV: تُضاف الرموز الجديدة، ويُعاد تسمية ما تغيّر اسمه، ولا يُحفظ شيء من ملف فيه سطر خاطئ.'],
      ['An approved payment can be **paid in parts**, each on its own day; the part that pays what is left marks it paid.', 'يمكن **دفع الطلب المعتمد على دفعات**، كل دفعة في يومها؛ والدفعة التي تسدد المتبقي تجعله مدفوعًا.'],
      ['**Dashboard** shows what is overdue, waiting and due soon, and a report of a month, a week or chosen days beside the period before; **Expense alerts** lists late payments and amounts unusual next to their own history.', 'تعرض **لوحة المدفوعات** المتأخر وما ينتظر وما يستحق قريبًا، وتقريرًا لشهر أو أسبوع أو أيام مختارة بجانب الفترة السابقة؛ وتسرد **تنبيهات المصروفات** الدفعات المتأخرة والمبالغ غير المعتادة مقارنة بتاريخها.'],
      ['**Payment reminders** lists what falls due within 7 days or is overdue, reminding 7, 3 and 1 day before, on the day and when late; **Download calendar file** on the calendar puts the same days in your phone\'s calendar.', 'تسرد **تذكيرات الدفع** ما يستحق خلال 7 أيام أو تأخر، وتذكّر قبل 7 أيام و3 أيام ويوم وفي اليوم وعند التأخر؛ ويضع **تنزيل ملف التقويم** في صفحة التقويم الأيام نفسها في تقويم هاتفك.'],
      ['**Branch scores** start at 100 and lose points for waste above 2%, deliveries with differences, no stock count in 30 days and rejected orders; they sit above the figures on the reports\' scorecard.', 'يبدأ **تقييم الفروع** من 100 ويخسر نقاطًا على الهدر فوق 2%، والاستلامات التي فيها فروقات، وعدم الجرد خلال 30 يومًا، والطلبات المرفوضة؛ ويظهر فوق الأرقام في بطاقة التقارير.'],
      ['**Purchase budgets** set a monthly figure for the warehouse, the factory and maintenance; the page shows what was spent before VAT, what approved orders still have to deliver, and what is left.', 'تحدد **ميزانيات المشتريات** رقمًا شهريًا للمستودع والمصنع والصيانة؛ وتعرض الصفحة ما صُرف قبل الضريبة، وما بقي على أوامر الشراء المعتمدة أن تسلّمه، والمتبقي.'],
      ['Above the **second approval** limit, a payment the CFO approves also waits for the administrator before it is paid; the limit counts the same supplier\'s week, so splitting it does not avoid it.', 'فوق حد **الموافقة الثانية**، تنتظر الدفعة التي يوافق عليها المدير المالي موافقة مدير النظام قبل دفعها؛ ويُحسب الحد مع أسبوع المورد نفسه، فلا يفيد تقسيمها.'],
      ['Nothing here sends money anywhere.', 'لا شيء هنا يرسل مالًا إلى أي جهة.'],
    ],
  },
  petty_cash: {
    what: ['Cash boxes kept at a place, what is spent from them and their top-ups.', 'صناديق النثرية في كل مكان، وما يُصرف منها وتعبئتها.'],
    steps: [
      ['The box\'s keeper records each **spend** with one to three receipt photos.', 'أمين الصندوق يسجّل كل **صرف** مع صورة إلى ثلاث صور للإيصال.'],
      ['Ask for a **top-up** to bring the box back to its float; someone else approves it.', 'اطلب **تعبئة** لإعادة الصندوق إلى رصيده؛ ويوافق عليها شخص آخر.'],
    ],
  },
  maintenance: {
    what: ['Maintenance jobs, from report to close, with schedules, licenses, assets and costs.', 'أعمال الصيانة من البلاغ حتى الإغلاق، مع الجداول والرخص والأصول والتكاليف.'],
    steps: [
      ['**Report a problem** where you are working.', '**أبلغ عن مشكلة** في مكان عملك.'],
      ['The supervisor **assigns** it to a technician, who starts it and marks it done.', 'المشرف **يسندها** إلى فني، يبدؤها ويعلّمها منجزة.'],
      ['Someone other than who did the job **closes** it.', 'يغلقها شخص غير الذي نفّذها.'],
    ],
    tips: [['Repeating work and license renewals raise their own jobs when they fall due.', 'الأعمال الدورية وتجديد الرخص تنشئ أعمالها تلقائيًا عند استحقاقها.']],
  },
  my_jobs: {
    what: ['A technician\'s own maintenance jobs.', 'أعمال الصيانة المسندة للفني.'],
    steps: [['Open a job, **start** it, and mark it **done** when finished.', 'افتح العمل، **ابدأه**، وعلّمه **منجزًا** عند الانتهاء.']],
  },
  branch_order_reports: {
    what: ['What each branch received, and the branch scorecard.', 'ما استلمه كل فرع، وبطاقة أداء الفروع.'],
    steps: [
      ['Pick a month or days; the report counts what arrived usable at each line\'s price.', 'اختر شهرًا أو أيامًا؛ والتقرير يحتسب ما وصل صالحًا بسعر كل سطر.'],
      ['**Download** what is shown as a spreadsheet file.', '**نزّل** ما هو معروض كملف جدول بيانات.'],
    ],
  },
  change_log: {
    what: ['Who changed what, and when.', 'من غيّر ماذا ومتى.'],
    steps: [['Filter by kind of record or by day, and open a line for the record.', 'صفِّ حسب نوع السجل أو اليوم، وافتح أي سطر للسجل.']],
  },
  items: {
    what: ['Every item the company holds, makes or sells, with its units.', 'كل صنف تملكه الشركة أو تصنعه أو تبيعه، مع وحداته.'],
    steps: [
      ['**Create an item**, or **bulk upload** many from a file.', '**أنشئ صنفًا**، أو استخدم **رفع جماعي** لعدة أصناف من ملف.'],
      ['Open an item to add packs (units) and to set its expiry rule.', 'افتح الصنف لإضافة العبوات (الوحدات) وتحديد قاعدة الانتهاء.'],
    ],
    tips: [['An item\'s code, kind and storage unit never change; an item is retired, never deleted.', 'رمز الصنف ونوعه ووحدة تخزينه لا تتغير؛ والصنف يُوقف ولا يُحذف.']],
  },
  transfer_prices: {
    what: ['The price a branch pays for each pack, from a moment onward.', 'السعر الذي يدفعه الفرع لكل عبوة، ابتداءً من لحظة معينة.'],
    steps: [['Set a new price from a moment; an order keeps the price it was placed at.', 'حدّد سعرًا جديدًا ابتداءً من لحظة؛ والطلب يحتفظ بالسعر عند إنشائه.']],
  },
  facilities: {
    what: ['Branches, warehouses, the factory and offices.', 'الفروع والمستودعات والمصنع والمكاتب.'],
    steps: [
      ['Add a place, with its address and the area a phone must be in to act there.', 'أضف مكانًا، مع عنوانه والنطاق الذي يجب أن يكون الهاتف فيه للعمل هناك.'],
      ['A place is closed, never deleted.', 'المكان يُغلق ولا يُحذف.'],
    ],
  },
  replenishment_sources: {
    what: ['Which warehouse or factory supplies each item to the branches.', 'أي مستودع أو مصنع يورّد كل صنف للفروع.'],
    steps: [['Set or clear an item\'s source.', 'حدّد مصدر الصنف أو امسحه.']],
  },
  order_cutoffs: {
    what: ['The time each day after which a branch order counts for the next day.', 'الوقت اليومي الذي يُحتسب بعده طلب الفرع لليوم التالي.'],
    steps: [['Set the cut-off for a supplying place, as hours and minutes.', 'حدّد وقت الإغلاق لمكان التوريد بالساعات والدقائق.']],
  },
  par_levels: {
    what: ['How much of each item a branch should hold; used to suggest its orders.', 'الكمية التي يجب أن يحتفظ بها الفرع من كل صنف؛ وتُستخدم لاقتراح طلباته.'],
    steps: [['Pick the branch and set each item\'s par, or clear it.', 'اختر الفرع وحدّد الكمية لكل صنف، أو امسحها.']],
  },
  users: {
    what: ['The people who sign in, their roles and where they work.', 'الأشخاص الذين يسجّلون الدخول، وأدوارهم وأماكن عملهم.'],
    steps: [
      ['Open a person to give or take away a role, at a place or everywhere.', 'افتح الشخص لمنح دور أو سحبه، في مكان معين أو في كل مكان.'],
    ],
  },
  roles: {
    what: ['What each role may read, change and approve.', 'ما يمكن لكل دور قراءته وتعديله والموافقة عليه.'],
    steps: [['Open a role to change its rights, or create a new one.', 'افتح الدور لتعديل صلاحياته، أو أنشئ دورًا جديدًا.']],
  },
  teams: {
    what: ['Groups of people for messages and shared calendars.', 'مجموعات من الأشخاص للرسائل والتقويمات المشتركة.'],
    steps: [['Create a team and add or remove its members; a team is retired, never deleted.', 'أنشئ فريقًا وأضف أعضاءه أو أزلهم؛ والفريق يُوقف ولا يُحذف.']],
  },
  capabilities: {
    what: ['Switch each module on or off, everywhere or at one place.', 'تشغيل أو إيقاف كل وحدة، في كل مكان أو في مكان واحد.'],
    steps: [
      ['Open a module to see its state and history.', 'افتح الوحدة لرؤية حالتها وسجلها.'],
      ['Change its state; a module others depend on cannot be closed while they are on.', 'غيّر حالتها؛ والوحدة التي تعتمد عليها وحدات أخرى لا تُغلق وهي تعمل.'],
    ],
  },
  settings: {
    what: ['Every setting in one place, by what it is about. Each one opens the page that keeps it, with its history.',
      'كل الإعدادات في مكان واحد، حسب موضوعها. يفتح كل إعداد الصفحة التي تحفظه، مع سجله.'],
    steps: [
      ['Find the setting under its heading, such as **Ordering** or **Finance**.', 'ابحث عن الإعداد تحت عنوانه، مثل **الطلبات** أو **المالية**.'],
      ['Open it to see its value at each place and change it there.', 'افتحه لترى قيمته في كل موقع وغيّره هناك.'],
    ],
    tips: [
      ['You see only the settings your role may open.', 'ترى فقط الإعدادات التي يسمح دورك بفتحها.'],
      ['Settings marked **Soon** are on their way.', 'الإعدادات المعلَّمة بـ**قريبًا** قيد الإعداد.'],
    ],
  },
  help: {
    what: ['The guide to every screen you may open, gathered by application: your own user manual.',
      'دليل كل شاشة يمكنك فتحها، مجمّعة حسب التطبيق: دليل الاستخدام الخاص بك.'],
    steps: [
      ['Open a screen\'s name to read its guide.', 'افتح اسم أي شاشة لقراءة دليلها.'],
      ['Use **Open this screen** to go straight to it.', 'استخدم **افتح هذه الشاشة** للانتقال إليها مباشرة.'],
    ],
  },
  general_ledger: {
    what: ['The trial balance for a month, and every account\'s lines.', 'ميزان المراجعة لشهر، وقيود كل حساب.'],
    steps: [
      ['Move between months with the arrows or pick one.', 'تنقّل بين الأشهر بالأسهم أو اختر شهرًا.'],
      ['Open an account\'s name to see each line booked to it and the balance after it.', 'افتح اسم الحساب لترى كل قيد عليه والرصيد بعده.'],
    ],
    tips: [['Stock movements at the warehouse and the factory are booked on their own once they are costed: receipts, branch orders, counts, waste, returns and production.',
      'تُقيّد حركات المخزون في المستودع والمصنع تلقائيًا بعد احتساب تكلفتها: الاستلام وطلبات الفروع والجرد والهدر والمرتجعات والإنتاج.']],
  },
  journals: {
    what: ['Entries written by hand: accruals, corrections and opening balances, as journal vouchers.',
      'قيود تُكتب يدويًا: المستحقات والتصحيحات والأرصدة الافتتاحية، كقيود يومية.'],
    steps: [
      ['Use **Write a journal**, choose the day, say what it is for and fill each line\'s debit or credit.', 'استخدم **اكتب قيدًا**، واختر اليوم، واكتب البيان، واملأ مدين كل سطر أو دائنه.'],
      ['The totals must agree before it is saved.', 'يجب أن يتساوى المجموعان قبل الحفظ.'],
      ['A journal waiting is **posted** or **returned** by someone other than whoever wrote it.', 'القيد المنتظر **يُرحَّل** أو **يُعاد** بيد شخص غير من كتبه.'],
    ],
    tips: [['A posted journal is never changed. **Reverse** it: a new journal turns every line round.',
      'القيد المرحّل لا يُعدَّل أبدًا. **اعكسه**: قيد جديد يعكس كل سطر.']],
  },
  books_dashboard: {
    what: ['The books at a glance, as the Spicy Meal ERP\'s finance dashboard: balances today, this month against last, twelve months of results, the biggest costs and what is waiting.',
      'الدفاتر بنظرة واحدة، كلوحة المالية في نظام سبايسي ميل: الأرصدة اليوم، وهذا الشهر مقابل الماضي، ونتائج اثني عشر شهرًا، وأكبر التكاليف، وما ينتظر إجراءً.'],
    steps: [
      ['Read the balances at the top. Each card opens the page behind it.', 'اقرأ الأرصدة في الأعلى. كل بطاقة تفتح الصفحة الخاصة بها.'],
      ['Settle anything under **Waiting** from the page it opens.', 'سوِّ ما تحت **بانتظار إجراء** من الصفحة التي يفتحها.'],
      ['Use **Read again** to see the books as they stand now.', 'استخدم **اقرأ مرة أخرى** لرؤية الدفاتر كما هي الآن.'],
    ],
    tips: [['Nothing here is typed: every figure is read from the books.', 'لا شيء هنا يُكتب يدويًا: كل رقم مقروء من الدفاتر.']],
  },
  books_check: {
    what: ['What is still open in the records before a month is closed, as the Spicy Meal ERP\'s Books Check.',
      'ما زال مفتوحًا في السجلات قبل إقفال الشهر، كفحص الدفاتر في نظام سبايسي ميل.'],
    steps: [
      ['Choose the month. It opens on last month.', 'اختر الشهر. تفتح الصفحة على الشهر الماضي.'],
      ['Settle each **Open** check from the page it links to, then **Read again**.', 'سوِّ كل فحص **مفتوح** من الصفحة المرتبطة به، ثم **اقرأ مرة أخرى**.'],
      ['When nothing is open, go to **Month end** and close the month.', 'عندما لا يبقى شيء مفتوح، اذهب إلى **إقفال الشهر** وأقفله.'],
    ],
    tips: [['A **Note** never stops a month being closed.', '**الملاحظة** لا تمنع إقفال الشهر أبدًا.']],
  },
  month_end: {
    what: ['Close a month when its books are done, or open it again saying why.', 'أقفل الشهر عند اكتمال دفاتره، أو افتحه مجددًا مع ذكر السبب.'],
    steps: [
      ['Check that no journal is still waiting in the month.', 'تأكد أنه لا يوجد قيد بانتظار الترحيل في الشهر.'],
      ['Use **Close month**. Everything costed so far is booked first.', 'استخدم **أقفل الشهر**. يُقيّد كل ما احتُسبت تكلفته أولًا.'],
    ],
    tips: [['A closed month takes no journal. Anything the books book into it on their own moves to the first open day after it.',
      'الشهر المقفل لا يقبل قيدًا. وما تقيّده الدفاتر فيه تلقائيًا يُنقل إلى أول يوم مفتوح بعده.']],
  },
  customers: {
    what: ['Customers who buy on credit, such as catering and companies: their invoices, credit notes and the money received.',
      'العملاء الذين يشترون بالآجل مثل التموين والشركات: فواتيرهم وإشعارات الدائن والمبالغ المحصلة.'],
    steps: [
      ['Use **Add a customer** with their name, VAT number and credit days.', 'استخدم **إضافة عميل** باسمه ورقمه الضريبي وأيام الائتمان.'],
      ['Use **Record an invoice** with the e-invoice number the e-invoicing system gave it, and its lines.',
        'استخدم **تسجيل فاتورة** برقم الفاتورة الإلكترونية الذي أعطاه نظام الفوترة، وبنودها.'],
      ['When money comes in, use **Record money received** and choose the invoices it pays, or leave it for the oldest first.',
        'عند التحصيل، استخدم **تسجيل مبلغ محصل** واختر الفواتير التي يسددها، أو اتركه لأقدمها أولًا.'],
      ['**Aging** shows what each customer owes by how late it is; **Statement** shows one customer\'s account to print.',
        'تعرض **أعمار الديون** ما على كل عميل حسب تأخره؛ ويعرض **كشف الحساب** حساب عميل واحد للطباعة.'],
    ],
    tips: [['Nothing is deleted. A wrong invoice is corrected with a credit note; the CFO cancels one only while nothing was received against it.',
      'لا يُحذف شيء. تُصحح الفاتورة الخاطئة بإشعار دائن؛ ولا يلغيها المدير المالي إلا إذا لم يُحصّل عليها شيء.']],
  },
  fixed_assets: {
    what: ['The company\'s vehicles, equipment, furniture and fit-out, with what each cost and is worth now.',
      'مركبات الشركة ومعداتها وأثاثها وتجهيزاتها، مع تكلفة كل منها وقيمتها الحالية.'],
    steps: [
      ['Use **Add an asset**, give its name, kind, where it is and the day it went into use.', 'استخدم **إضافة أصل**، واذكر اسمه ونوعه وموقعه وتاريخ بدء استخدامه.'],
      ['Say how it was paid for, its cost and VAT, what it should be worth at the end and its life in months.',
        'اذكر طريقة شرائه وتكلفته وضريبته وقيمته المتوقعة في النهاية وعمره بالأشهر.'],
      ['When it is sold, scrapped or stolen, use **Sell or write off** and say what came in.',
        'عند بيعه أو تلفه أو سرقته، استخدم **بيع أو شطب** واذكر المبلغ المستلم.'],
    ],
    tips: [['Depreciation is booked on its own at the end of each month. An asset entered by mistake is cancelled by the CFO.',
      'يُقيَّد الإهلاك تلقائيًا في نهاية كل شهر. والأصل المُدخل خطأً يلغيه المدير المالي.']],
  },
  bank_reconciliation: {
    what: ['Each bank account\'s statement, its lines matched to the payments already marked paid, and the month set beside the books.',
      'كشف كل حساب بنكي، وأسطره مطابقة مع الدفعات المسجَّلة مدفوعة، والشهر مقارنًا بالدفاتر.'],
    steps: [
      ['Choose the bank account and the month. Use **Import a statement** and choose the CSV your bank gives.',
        'اختر الحساب البنكي والشهر. استخدم **استيراد كشف حساب** واختر ملف CSV الذي يعطيك إياه البنك.'],
      ['Check which column holds the date, the description and the amounts, then **Import**.',
        'تأكد من العمود الذي يحمل التاريخ والبيان والمبالغ، ثم **استيراد**.'],
      ['For each line of money out, use **Match** and choose the payment it is.', 'لكل سطر خارج، استخدم **مطابقة** واختر الدفعة التي يمثلها.'],
      ['**Set aside** a bank fee or a transfer between your accounts, saying why.', '**جنّب** الرسوم البنكية أو التحويل بين حساباتك، مع ذكر السبب.'],
      ['Use **Book to an account** for a line no payment explains, money in included, and choose the account.',
        'استخدم **ترحيل إلى حساب** للسطر الذي لا تفسره دفعة، ومنه المبالغ الداخلة، واختر الحساب.'],
      ['Under **Bank rules**, add a rule so lines with the same words are booked by themselves next time.',
        'في **قواعد البنك**، أضف قاعدة لتُرحَّل الأسطر ذات الكلمات نفسها تلقائيًا في المرة القادمة.'],
    ],
    tips: [['A line already imported is left out. Only the CFO keeps one the bank really made twice, saying why, and only the CFO voids a line imported by mistake.',
      'يُستبعد السطر المستورد من قبل. ولا يحتفظ بسطر كرره البنك فعلًا إلا المدير المالي مع ذكر السبب، ولا يلغي سطرًا استُورد خطأً إلا هو.']],
  },
  auditor_export: {
    what: ['Every line the books hold for the months chosen, and the chart of accounts, as spreadsheet files for your auditor.',
      'كل سطر في الدفاتر للأشهر المختارة، ودليل الحسابات، كملفات جداول لمراجع الحسابات.'],
    steps: [
      ['Choose the first and the last month, up to twelve.', 'اختر الشهر الأول والأخير، حتى اثني عشر شهرًا.'],
      ['Check that debits and credits are equal, then use **Download the lines**.', 'تأكد من تساوي المدين والدائن، ثم استخدم **تنزيل الأسطر**.'],
      ['Use **Download the chart** for the accounts the lines name.', 'استخدم **تنزيل دليل الحسابات** للحسابات التي تذكرها الأسطر.'],
    ],
    tips: [['The files are made in your browser from what the books hold now; nothing is sent anywhere.',
      'تُنشأ الملفات في متصفحك مما تحمله الدفاتر الآن، ولا يُرسل شيء إلى أي مكان.']],
  },
  staff: {
    what: ['Everyone who works for the company, with the job, department and workplace the Spicy Meal staff list keeps, and the history of every change.',
      'كل من يعمل في الشركة، مع المسمى الوظيفي والقسم ومكان العمل كما تحفظها قائمة موظفي سبايسي ميل، وسجل كل تغيير.'],
    steps: [
      ['Filter by status, job, department or facility, or search by name or number.', 'صفِّ حسب الحالة أو الوظيفة أو القسم أو المنشأة، أو ابحث بالاسم أو الرقم.'],
      ['Open a person and use **Edit** to change their details; **History** shows who changed what.', 'افتح شخصًا واستخدم **تعديل** لتغيير بياناته؛ ويعرض **السجل** من غيّر ماذا.'],
      ['To change many at once, use **Import the staff file**: check the preview, then import.', 'لتغيير الكثير مرة واحدة، استخدم **استيراد ملف الموظفين**: راجع المعاينة ثم استورد.'],
    ],
    tips: [['People are added by the Lazywait staff sync or on the People page, and signing in is switched off there too. A file naming an unknown employee number imports nothing.',
      'يُضاف الأشخاص من مزامنة موظفي Lazywait أو من صفحة الأشخاص، ويُوقف الدخول من هناك أيضًا. والملف الذي يذكر رقمًا وظيفيًا غير معروف لا يُستورد منه شيء.']],
  },
  scheduling: {
    what: ['What a staff schedule needs to know, as the Spicy Meal staff app keeps it: each person\'s facts, each workplace\'s, the company\'s rules, and a check of what does not fit.',
      'ما يحتاجه جدول الموظفين كما يحفظه تطبيق موظفي سبايسي ميل: بيانات كل شخص، وبيانات كل مكان عمل، وقواعد الشركة، وفحص لما لا يتوافق.'],
    steps: [
      ['On **People**, open a person and fill in their jobs, shifts, day off and places, then tick **Confirmed**.', 'في **الأشخاص**، افتح شخصًا وعبّئ وظائفه ووردياته ويوم إجازته وأماكنه، ثم ضع علامة **مؤكدة**.'],
      ['On **Workplaces**, set each branch\'s shifts, opening hours and people needed.', 'في **أماكن العمل**، حدد ورديات كل فرع وساعات عمله والعدد المطلوب.'],
      ['On **Rules**, set the company\'s rules once; then read the **Facts check**.', 'في **القواعد**، حدد قواعد الشركة مرة واحدة؛ ثم اقرأ **فحص البيانات**.'],
    ],
    tips: [['Anything left empty stays "not recorded": nothing is worked out or guessed, and the facts check changes nothing.',
      'ما يُترك فارغًا يبقى "غير مسجل": لا يُستنتج شيء ولا يُخمَّن، وفحص البيانات لا يغيّر شيئًا.']],
  },
  staff_schedules: {
    what: ['Who works where on which day, as the Spicy Meal staff app keeps it: loaded from your own plan file exactly as it is, then changed one person\'s day at a time.',
      'من يعمل أين وفي أي يوم كما يحفظه تطبيق موظفي سبايسي ميل: يُحمَّل من ملف خطتك كما هو تمامًا، ثم يُغيَّر يوم شخص واحد في كل مرة.'],
    steps: [
      ['Use **Load a plan file**, choose the .json file, say what each unknown place is (and, for the call centre, who each name is), check the preview, then **Load**.',
        'استخدم **تحميل ملف خطة**، واختر ملف ‎.json‎، وحدّد ما هو كل مكان غير معروف (ومن هو كل اسم لمركز الاتصال)، وراجع المعاينة ثم **تحميل**.'],
      ['Open a schedule and read it **By person**, **By branch** or **One person**; press a day to change it, with a reason.', 'افتح جدولًا واقرأه **حسب الشخص** أو **حسب الفرع** أو **شخص واحد**؛ واضغط على يوم لتغييره مع ذكر السبب.'],
      ['**Print** one page per person, one per branch, or everyone week by week, in English or Arabic.', '**اطبع** صفحة لكل شخص، أو لكل فرع، أو الجميع أسبوعًا بأسبوع، بالعربية أو الإنجليزية.'],
      ['Or use **Build the next schedule**: choose what to carry on from, check the draft and what it lists, then **Save the draft**. Change any day you need, then press **Start using it**.',
        'أو استخدم **إعداد الجدول التالي**: اختر ما تتابع منه، وراجع المسودة وما تذكره، ثم **حفظ المسودة**. غيّر أي يوم تحتاجه، ثم اضغط **ابدأ استخدامه**.'],
    ],
    tips: [['**Worth a look** only points at gaps; nothing is changed. Every change raises the version and is kept in **History**; a schedule is put away, never deleted.',
      '**يستحق النظر** يشير إلى النواقص فقط ولا يغيّر شيئًا. كل تغيير يرفع النسخة ويُحفظ في **السجل**؛ ويُحفظ الجدول جانبًا ولا يُحذف أبدًا.']],
  },
  financial_statements: {
    what: ['Profit and loss, the cash flow and results by branch for a period, and the balance sheet and supplier balances at a month\'s end, drawn from the books.',
      'قائمة الدخل والتدفقات النقدية ونتائج الفروع لفترة، والميزانية وأرصدة الموردين في نهاية شهر، من الدفاتر.'],
    steps: [
      ['Choose **Profit and loss**, **Balance sheet**, **Cash flow**, **Results by branch** or **Supplier balances**, then the month.',
        'اختر **قائمة الدخل** أو **الميزانية** أو **التدفقات النقدية** أو **نتائج الفروع** أو **أرصدة الموردين**، ثم الشهر.'],
      ['For a period, choose the month, its quarter or the year to date.', 'للفترة، اختر الشهر أو ربعه أو منذ بداية السنة.'],
      ['To compare profit and loss, choose the period before or the same period last year.', 'لمقارنة قائمة الدخل، اختر الفترة السابقة أو الفترة نفسها من العام الماضي.'],
      ['Results by branch show each branch\'s sales, food cost and its share of sales, and what is left.',
        'تُظهر نتائج الفروع مبيعات كل فرع وتكلفة الطعام ونسبتها من المبيعات وما يتبقى.'],
      ['**General journal** lists every entry of the period in the order booked, its debits and credits side by side.',
        '**دفتر اليومية العامة** يعرض كل قيود الفترة بترتيب تسجيلها، المدين والدائن جنبًا إلى جنب.'],
    ],
    tips: [['The balance sheet shows this year\'s profit on its own line until it is carried to retained earnings by a journal.',
      'تُظهر الميزانية ربح السنة في سطر مستقل حتى يُرحَّل إلى الأرباح المبقاة بقيد يومية.']],
  },
  profit_plan: {
    what: ['Each income, cost and expense account\'s budget for the year, beside what the books hold, for the whole company or one branch.',
      'موازنة كل حساب إيرادات وتكاليف ومصروفات للسنة، بجانب ما في الدفاتر، للشركة كلها أو لفرع واحد.'],
    steps: [
      ['Choose the year, how far into it to read, and the company or a branch.', 'اختر السنة، وإلى أي شهر تُقرأ، والشركة أو فرعاً.'],
      ['The CFO uses **Change budget** on an account and types each month in riyals.', 'يستخدم المدير المالي **تعديل الموازنة** على حساب ويكتب كل شهر بالريال.'],
    ],
    tips: [['A difference in red goes against the plan: income below it, or a cost above it.',
      'الفرق بالأحمر يخالف الخطة: إيرادات أقل منها، أو تكلفة أعلى منها.']],
  },
  vat_return: {
    what: ['The VAT a month or quarter owes ZATCA, from the books\' own VAT accounts.', 'ضريبة القيمة المضافة المستحقة لشهر أو ربع، من حسابات الضريبة في الدفاتر.'],
    steps: [
      ['Choose the month, and the month or its quarter.', 'اختر الشهر، ثم الشهر أو ربعه.'],
      ['Copy the figures into your return on the ZATCA portal.', 'انقل الأرقام إلى إقرارك في بوابة الهيئة.'],
      ['Once the period has ended and you have filed it, use **Record as filed** with the day and ZATCA\'s reference.',
        'بعد انتهاء الفترة وتقديم الإقرار، استخدم **تسجيل كمقدَّم** مع اليوم ومرجع الهيئة.'],
      ['When you pay it, use **Record as paid** with the day and the bank account it left.', 'عند السداد، استخدم **تسجيل كمدفوع** مع اليوم والحساب البنكي الذي خرج منه.'],
    ],
    tips: [['Nothing is sent to ZATCA or a bank from here. A return not yet paid can be cancelled, saying why.',
      'لا يُرسَل شيء إلى الهيئة أو البنك من هنا. يمكن إلغاء إقرار لم يُسدَّد بعد، مع ذكر السبب.']],
  },
  chart_of_accounts: {
    what: ['The accounts the books keep, starting from the Spicy Meal ERP\'s standard chart.',
      'الحسابات التي تمسكها الدفاتر، بدءًا من الدليل القياسي لنظام سبايسي ميل.'],
    steps: [
      ['Find an account by its code or name; accounts are grouped by type.', 'ابحث عن الحساب برمزه أو اسمه؛ الحسابات مجمّعة حسب النوع.'],
      ['Use **Add account** for a new one: its first digit follows its type.', 'استخدم **أضف حسابًا** لحساب جديد: رقمه الأول يتبع نوعه.'],
      ['**Switch off** an account you no longer use, saying why. **System** accounts stay on.', '**أوقف** حسابًا لم تعد تستخدمه، مع ذكر السبب. حسابات **النظام** تبقى مفعّلة.'],
    ],
    tips: [['An account keeps its type. A system account also keeps its group, because the books post to it.',
      'يبقى الحساب على نوعه. ويبقى حساب النظام أيضًا في مجموعته، لأن الدفاتر تقيّد عليه.']],
  },
  lazywait: {
    what: ['The connection to Lazywait, and what each night\'s pull brought in.', 'الربط مع ليزي ويت، وما جلبه السحب الليلي.'],
    steps: [
      ['Connect Lazywait once, then choose which of its branches are ours.', 'اربط ليزي ويت مرة واحدة، ثم اختر أي فروعه تخصنا.'],
      ['New **staff** come in each night as people who cannot sign in yet. Where Lazywait gives no employee number, the ERP gives the next free one from 900001.', 'يصل **الموظفون** الجدد كل ليلة كأشخاص لا يستطيعون الدخول بعد. وحيث لا تعطي ليزي ويت رقمًا وظيفيًا، يعطي النظام الرقم التالي المتاح من 900001.'],
      ['Review each new **raw material** it lists: add it as an item, link it to one, or skip it.', 'راجع كل **مادة خام** جديدة يعرضها: أضفها كصنف، أو اربطها بصنف، أو تجاوزها.'],
      ['New **menu items** wait among the till products with their menu price: map each before it first sells.', 'تنتظر **أصناف القائمة** الجديدة بين منتجات الكاشير مع سعرها في القائمة: اربط كل منها قبل أول بيع له.'],
    ],
  },
};
