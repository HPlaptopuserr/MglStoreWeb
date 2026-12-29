import { ArrowUpRight } from "lucide-react";
import { PosDialog } from "@/features/pos/components/PosDialog";

interface Guide {
  title: string;
  steps: string[];
  reference?: { label: string; href: string };
}

const requestGuides: Guide[] = [
  {
    title: "Бараа татах",
    steps: [
      "Агуулахаа сонгоод бараа, тоо хэмжээгээ сагсанд нэмнэ.",
      "Сагсаа нягтлаад «Захиалга баталгаажуулах» товчийг дарна.",
      "Бараа таталтын түүхээс хүсэлт, хүргэлтийн явцыг харна.",
    ],
  },
  {
    title: "Буцаалт",
    steps: [
      "«Create Return» товчийг дарж, хүлээн авсан хүргэлтээ сонгоно.",
      "Буцаах шалтгаанаа бичээд «Submit Request» товчоор илгээнэ.",
      "Шийдвэрийг буцаалтын түүхээс харна.",
    ],
  },
  {
    title: "Картын терминал",
    steps: [
      "Терминалын үйлчилгээ үзүүлэгчээ сонгож, холбоо барих нэр, утсаа оруулна.",
      "«Хүсэлт илгээх» товчийг дарж, шийдвэрийг хүсэлтийн түүхээс харна.",
    ],
  },
];

export const programGuides = {
  ebarimt: {
    title: "eBarimt PosAPI 3.0",
    steps: [
      "Кассын Windows компьютер дээр ZIP файлаа бүрэн задлаад Package/windows хавтас дахь PosAPI_Setup-ийг ажиллуулна.",
      "PosService-ийг асаана. «Татвар шалгах» → «PosAPI нээх» товчоор удирдлагын хуудсыг нээж, операторын эрхээр нэвтэрч кассаа идэвхжүүлнэ.",
      "«Кассын мэдээлэл» хэсгээс POS дугаар, борлуулагчийн ТТД-ийг харж, Admin дахь кассын тохиргоотой тулгана.",
      "«Алдаатай баримт» хэсгээс тухайн компьютерийн PosAPI-д бүртгэгдсэн алдаатай баримтыг шалгана.",
    ],
    reference: {
      label: "PosAPI 3.0-ийн албан заавар",
      href: "https://developer.itc.gov.mn/detail/proj-1787042993564?item=doc-1787208308636",
    },
  },
  bridge: {
    title: "PAX A35 Bridge",
    steps: [
      "Кассын Windows компьютерт банкны PGW/USB драйверийг суулгаад терминалаа USB кабелиар холбоно.",
      "Анх суулгахдаа EXE файлыг ажиллуулж, ZIP шинэчлэлтийг суулгана. Admin → Vendor & POS → Vendor касс → PAX A35 холбох хэсгээс холбоосоо хуулна.",
      "Холбоосыг 10 минутын дотор PAX A35 Connect-д нэг удаа оруулаад Admin дээр «Холбогдсон» эсэхийг шалгана.",
      "Шинэчлэхдээ гүйлгээ дууссаны дараа ZIP файлаа бүрэн задалж, apply-fix.cmd файлыг ажиллуулаад POS хуудсаа шинэчилнэ.",
    ],
  },
  anydesk: {
    title: "AnyDesk",
    steps: [
      "Windows дээр EXE файлыг ажиллуулна. macOS дээр DMG файлыг нээж, AnyDesk-ийг Applications хавтас руу хуулна.",
      "Тусламж хүссэн ажилтандаа AnyDesk хаягаа өгч, холбогдох хүнийг нягтлаад хүсэлтийг зөвшөөрнө.",
      "Ажил дуусмагц «Disconnect» товчоор холболтыг салгана.",
    ],
  },
} satisfies Record<string, Guide>;

const taxGuide: Guide = {
  title: "Татвар, баримт",
  steps: [
    "Барааны тохиргоонд татварын төрөл, НХАТ, ангиллын кодоо нягтална. НӨАТ-аас чөлөөлөгдсөн болон 0%-ийн бараанд татварын бүтээгдэхүүний кодыг сонгоно.",
    "Төлбөр баталгаажсаны дараа «Хувь хүн» эсвэл «Байгууллага»-ыг сонгоно.",
    "Байгууллагын 7 оронтой регистрээр ТТД-ийг лавлаж, нэр, дугаарыг тулгаад баримтаа гаргана.",
  ],
};

export function GuideSteps({ guide }: { guide: Guide }) {
  return (
    <div className="space-y-2 text-sm leading-6 text-slate-700">
      <ol className="list-decimal space-y-1.5 pl-5 marker:font-semibold marker:text-slate-500">
        {guide.steps.map(step => <li key={step}>{step}</li>)}
      </ol>
      {guide.reference && (
        <a
          href={guide.reference.href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-10 items-center gap-1.5 font-semibold text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600"
        >
          {guide.reference.label}
          <ArrowUpRight size={16} aria-hidden="true" />
        </a>
      )}
    </div>
  );
}

export function RequestGuidesDialog({ onClose }: { onClose: () => void }) {
  return (
    <PosDialog title="Хүсэлт, кассын заавар" onClose={onClose} wide>
      <div className="grid gap-5 md:grid-cols-2">
        {[...requestGuides, taxGuide, ...Object.values(programGuides)].map(guide => (
          <section key={guide.title} className="space-y-2 rounded-xl border border-slate-200 p-4">
            <h3 className="font-bold text-slate-950">{guide.title}</h3>
            <GuideSteps guide={guide} />
          </section>
        ))}
      </div>
    </PosDialog>
  );
}
