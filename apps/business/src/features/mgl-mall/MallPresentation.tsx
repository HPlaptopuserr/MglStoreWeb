import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Building2,
  Download,
  MapPin,
} from "lucide-react";
import {
  branchCount,
  displayNumber,
  mallFormats,
  mallNavigation,
  type MallFormat,
  type MallFormatId,
} from "./content";
import styles from "./mall.module.css";

function MallShell({
  children,
  active,
}: {
  children: ReactNode;
  active?: MallFormatId | "conversion";
}) {
  return (
    <div className={styles.site}>
      <a className={styles.skipLink} href="#mall-content">
        Үндсэн агуулга руу
      </a>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link
            href="/mgl-mall"
            className={styles.brand}
            aria-label="MGL MALL танилцуулгын нүүр"
          >
            <span className={styles.brandMark}>
              <Building2 size={25} strokeWidth={1.6} aria-hidden="true" />
            </span>
            <span>
              MGL MALL<small>ХУДАЛДАА · ҮЙЛЧИЛГЭЭ</small>
            </span>
          </Link>
          <nav className={styles.navigation} aria-label="MGL MALL төслүүд">
            {mallNavigation.map((item) => (
              <Link
                key={item.id}
                href={item.href}
                aria-current={active === item.id ? "page" : undefined}
                className={item.id === "plaza" ? styles.plazaLink : undefined}
              >
                <span>{item.label}</span>
                {item.id === "plaza" ? (
                  <ArrowUpRight size={15} aria-hidden="true" />
                ) : (
                  <span className={styles.navDot} aria-hidden="true" />
                )}
              </Link>
            ))}
          </nav>
          <Link
            href="/mgl-mall/convert"
            className={styles.conversionLink}
            aria-current={active === "conversion" ? "page" : undefined}
          >
            <Building2 size={18} aria-hidden="true" />
            <span>
              Бэлэн объектоо
              <br />
              <strong>MGL MALL болгох</strong>
            </span>
            <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </header>
      <main id="mall-content">{children}</main>
      <footer className={styles.footer}>
        <Link href="/mgl-mall" className={styles.footerBrand}>
          MGL MALL<span>Монгол бизнесийн хамтын орон зай.</span>
        </Link>
        <div>
          <a href="https://mglstore.mn">
            MGL Store <ArrowUpRight size={14} aria-hidden="true" />
          </a>
          <a href="mailto:info@mglstore.mn">
            Хамтран ажиллах <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        </div>
      </footer>
    </div>
  );
}

function Architecture({
  format,
  priority = false,
}: {
  format: MallFormat;
  priority?: boolean;
}) {
  return (
    <figure className={styles.architecture}>
      <Image
        src={`/mgl-mall/${format.id}-architecture.png`}
        width={1254}
        height={1254}
        sizes="(max-width: 760px) 100vw, 55vw"
        priority={priority}
        alt={`${format.name} — барилгын гадна фасад болон авто зогсоолтой ерөнхий загвар зураг`}
      />
      <figcaption>
        БАРИЛГЫН ЗАГВАР ЗУРАГ <span>{format.id.toUpperCase()} / MGL MALL</span>
      </figcaption>
    </figure>
  );
}

export function MallOverview() {
  const totalBranches = mallFormats.reduce(
    (total, format) => total + branchCount(format),
    0,
  );
  return (
    <MallShell>
      <section
        className={styles.overviewBanner}
        aria-label="MGL MALL сүлжээний хамтын ажиллагаа"
      >
        <Image
          src="/mgl-mall/network-partnership-banner.jpg"
          width={1280}
          height={720}
          sizes="(max-width: 760px) calc(100vw - 40px), (max-width: 1500px) 92vw, 1372px"
          priority
          alt="Үйлдвэрлэгч, импортлогчдод: Нэг цэгээс эхэлж, олон салбарт хүрье. MGL MALL-д талбай худалдаж аваад тусдаа худалдагч авахгүйгээр нэгдсэн кассаар борлуулаарай. Гишүүд барааг MGL STORE-оос хямдралтай авах эсвэл урамшууллаа ашиглан онлайнаар захиалж хүргүүлнэ. Улаанбаатар, 21 аймагт 500,000 гишүүн, 29 MGL MALL, 1,000 MGL STORE байгуулах зорилттой. Хамтран ажиллах: 9511 4691, 8046 4848."
        />
      </section>
      <section className={styles.hero} aria-labelledby="mall-title">
        <div className={styles.heroCopy}>
          <span className={styles.eyebrow}>
            <span /> МОНГОЛ БИЗНЕСИЙН ХАМТЫН ОРОН ЗАЙ
          </span>
          <h1 id="mall-title">
            Нэг сүлжээ.
            <br />
            Олон <em>боломж.</em>
          </h1>
          <p>
            MGL MALL — худалдаа, үйлчилгээ, Монгол бизнесүүдийг нэг дор нэгтгэх
            төвүүдийн сүлжээ. Өөр өөр хэмжээ, байршилд зориулсан дөрвөн
            загвартай танилцаарай.
          </p>
          <div className={styles.actions}>
            <a className={styles.primaryAction} href="#formats">
              Загваруудаас сонгох <ArrowDown size={17} aria-hidden="true" />
            </a>
            <Link
              className={styles.textAction}
              href="/building/projects/euro-plaza"
            >
              MGL PLAZA үзэх <ArrowUpRight size={17} aria-hidden="true" />
            </Link>
          </div>
          <dl className={styles.heroStats}>
            <div>
              <dt>Хөгжүүлэлтийн загвар</dt>
              <dd>04</dd>
            </div>
            <div>
              <dt>Барилгын талбай</dt>
              <dd>
                3,000–13,000 <small>м²</small>
              </dd>
            </div>
            <div>
              <dt>Төлөвлөсөн салбар</dt>
              <dd>{totalBranches}</dd>
            </div>
          </dl>
        </div>
        <div className={styles.heroVisual}>
          <figure className={styles.architecture}>
            <Image
              src="/mgl-mall/mall-introduction.png"
              width={872}
              height={878}
              sizes="(max-width: 760px) 100vw, 50vw"
              alt="MGL MALL — шар фасадтай худалдаа, үйлчилгээний төвийн гадна төрх болон зогсоолтой ерөнхий загвар зураг"
            />
            <figcaption>
              MGL MALL <span>БАРИЛГЫН ЗАГВАР ЗУРАГ</span>
            </figcaption>
          </figure>
        </div>
      </section>

      <section
        className={styles.formatsSection}
        id="formats"
        aria-labelledby="formats-title"
      >
        <div className={styles.sectionHeading}>
          <div>
            <span className={styles.eyebrow}>MGL MALL COLLECTION</span>
            <h2 id="formats-title">Хэмжээ бүрд шинэ боломж.</h2>
          </div>
          <p>
            Төсөв, талбай болон төлөвлөсөн байршлыг загвар тус бүрээр харьцуулж
            үзээрэй.
          </p>
        </div>
        <div className={styles.formatGrid}>
          {mallFormats.map((format) => (
            <Link
              key={format.id}
              href={`/mgl-mall/${format.id}`}
              className={styles.formatCard}
            >
              <div className={styles.cardImage}>
                <Image
                  src={`/mgl-mall/${format.id}-architecture.png`}
                  fill
                  sizes="(max-width: 600px) 100vw, (max-width: 1000px) 50vw, 25vw"
                  alt={`${format.name} барилгын загвар`}
                />
                <span>{format.id.toUpperCase()}</span>
                <ArrowUpRight
                  className={styles.cardArrow}
                  size={22}
                  aria-hidden="true"
                />
              </div>
              <div className={styles.cardBody}>
                <h3>{format.name}</h3>
                <p>{format.description}</p>
                <dl>
                  <div>
                    <dt>Нийт талбай</dt>
                    <dd>{displayNumber(format.buildingArea)} м²</dd>
                  </div>
                  <div>
                    <dt>Нэг салбарын төсөв</dt>
                    <dd>{format.budgetBillions} тэрбум ₮</dd>
                  </div>
                </dl>
                <span className={styles.cardCta}>
                  Танилцуулга үзэх <ArrowRight size={16} aria-hidden="true" />
                </span>
              </div>
            </Link>
          ))}
        </div>
      </section>

      <section className={styles.plazaSection} aria-labelledby="plaza-title">
        <div className={styles.plazaImage}>
          <Image
            src="/building/euro-plaza/vision-mgl-mall-surrounding-parking.png"
            fill
            sizes="(max-width: 760px) 100vw, 55vw"
            alt="MGL PLAZA хотхон, MGL MALL барилгыг тойрсон зогсоолтой ерөнхий төлөвлөлт"
          />
        </div>
        <div className={styles.plazaCopy}>
          <span className={styles.eyebrow}>ИНТЕРАКТИВ ТӨЛӨВЛӨЛТ</span>
          <h2 id="plaza-title">MGL PLAZA</h2>
          <p>
            Хотхоноос барилгаа сонгож, давхар болон худалдаа, үйлчилгээний
            талбайн төлөвлөлттэй танилцаарай.
          </p>
          <Link
            href="/building/projects/euro-plaza"
            className={styles.primaryAction}
          >
            Хотхон руу орох <ArrowUpRight size={18} aria-hidden="true" />
          </Link>
          <span className={styles.plazaNote}>Блок → Давхар → Талбай</span>
        </div>
      </section>
    </MallShell>
  );
}

export function MallFormatPresentation({ format }: { format: MallFormat }) {
  const others = mallFormats.filter((item) => item.id !== format.id);
  const metrics = [
    {
      label: "Барилгын нийт талбай",
      value: displayNumber(format.buildingArea),
      unit: "м²",
    },
    { label: "Газрын талбай", value: String(format.landHectares), unit: "га" },
    { label: "Авто зогсоол", value: String(format.parking), unit: "машин" },
    { label: "Давхар", value: format.floors, unit: "" },
  ];
  return (
    <MallShell active={format.id}>
      <section className={styles.detailHero} aria-labelledby="format-title">
        <div className={styles.detailCopy}>
          <Link href="/mgl-mall" className={styles.backLink}>
            <ArrowLeft size={15} aria-hidden="true" /> Бүх загвар
          </Link>
          <span className={styles.eyebrow}>
            MGL MALL / {format.id.toUpperCase()} ЗАГВАР
          </span>
          <h1 id="format-title">
            MGL MALL <em>{format.id.toUpperCase()}</em>
          </h1>
          <p className={styles.detailDescription}>{format.description}</p>
          <div className={styles.budget}>
            <span>Нэг салбарын төсөв</span>
            <strong>
              {format.budgetBillions} тэрбум <small>₮</small>
            </strong>
            <p>Барилга, гадна талбай, авто зогсоол</p>
          </div>
          <dl className={styles.metrics}>
            {metrics.map((metric) => (
              <div key={metric.label}>
                <dt>{metric.label}</dt>
                <dd>
                  {metric.value} <small>{metric.unit}</small>
                </dd>
              </div>
            ))}
          </dl>
          <a
            className={styles.downloadLink}
            href={`/mgl-mall/MGL-MALL-${format.id.toUpperCase()}.pdf`}
            download
          >
            <Download size={17} aria-hidden="true" /> Танилцуулга татах{" "}
            <span>PDF</span>
          </a>
        </div>
        <div className={styles.detailVisual}>
          <Architecture format={format} priority />
        </div>
      </section>

      <section
        className={styles.locationsSection}
        aria-labelledby="locations-title"
      >
        <div className={styles.sectionHeading}>
          <div>
            <span className={styles.eyebrow}>ХӨГЖҮҮЛЭЛТИЙН ЧИГЛЭЛ</span>
            <h2 id="locations-title">Төлөвлөсөн байршлууд</h2>
          </div>
          <span className={styles.branchBadge}>
            {branchCount(format)} салбар
          </span>
        </div>
        <ul className={styles.locationGrid}>
          {format.locations.map((location) => (
            <li key={`${location.region}-${location.city ?? ""}`}>
              <MapPin size={20} aria-hidden="true" />
              <div>
                <span>{location.region}</span>
                <strong>{location.city ?? location.region}</strong>
              </div>
              <span className={styles.locationCount}>
                {location.branches} салбар
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.moreSection} aria-labelledby="more-title">
        <div className={styles.sectionHeading}>
          <div>
            <span className={styles.eyebrow}>MGL MALL COLLECTION</span>
            <h2 id="more-title">Бусад загвартай танилцах</h2>
          </div>
        </div>
        <div className={styles.moreGrid}>
          {others.map((item) => (
            <Link href={`/mgl-mall/${item.id}`} key={item.id}>
              <span className={styles.moreSize}>{item.id.toUpperCase()}</span>
              <div>
                <h3>{item.name}</h3>
                <p>
                  {displayNumber(item.buildingArea)} м² · {item.budgetBillions}{" "}
                  тэрбум ₮
                </p>
              </div>
              <ArrowUpRight size={22} aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>
    </MallShell>
  );
}

export function MallConversionPresentation() {
  return (
    <MallShell active="conversion">
      <section className={styles.hero} aria-labelledby="conversion-title">
        <div className={styles.heroCopy}>
          <span className={styles.eyebrow}>
            БЭЛЭН ОБЪЕКТТОЙ БИЗНЕС ЭРХЛЭГЧДЭД
          </span>
          <h1 id="conversion-title">
            Бэлэн объектоо
            <br />
            <em>MGL MALL</em> болгох.
          </h1>
          <p>
            Улаанбаатар болон 21 аймагт 2,000 м² болон түүнээс дээш талбайтай
            бэлэн объекттой бол танай барилгад MGL MALL-ийн салбар нээх боломжийг
            ярилцъя. Байршил, хэмжээ, зургаа хамтын ажиллагааны саналын хамт
            илгээгээрэй.
          </p>
          <div className={styles.actions}>
            <a
              className={styles.primaryAction}
              href="https://mglstore.mn/company/partnership"
            >
              Хамтрах санал илгээх <ArrowUpRight size={17} aria-hidden="true" />
            </a>
            <a
              className={styles.textAction}
              href="mailto:info@mglstore.mn?subject=MGL%20MALL%20-%20%D0%91%D1%8D%D0%BB%D1%8D%D0%BD%20%D0%BE%D0%B1%D1%8A%D0%B5%D0%BA%D1%82"
            >
              И-мэйлээр холбогдох <ArrowUpRight size={17} aria-hidden="true" />
            </a>
          </div>
        </div>
        <div className={styles.heroVisual}>
          <figure className={styles.architecture}>
            <Image
              src="/mgl-mall/existing-property-invitation.jpg"
              width={1024}
              height={1280}
              sizes="(max-width: 760px) 100vw, 50vw"
              priority
              alt="Улаанбаатар болон 21 аймагт 2,000 м² болон түүнээс дээш талбайтай барилгад MGL MALL-ийн салбар нээх хамтын ажиллагааны урилга. Байршил, хэмжээ, зургаа илгээгээрэй."
            />
            <figcaption>
              MGL MALL <span>БЭЛЭН ОБЪЕКТЫН ХАМТЫН АЖИЛЛАГАА</span>
            </figcaption>
          </figure>
        </div>
      </section>
      <section
        className={styles.locationsSection}
        aria-labelledby="conversion-info-title"
      >
        <div className={styles.sectionHeading}>
          <div>
            <span className={styles.eyebrow}>
              ХАМТЫН АЖИЛЛАГААНЫ ЭХНИЙ АЛХАМ
            </span>
            <h2 id="conversion-info-title">Объектоо танилцуулаарай.</h2>
          </div>
          <p>
            Эдгээр мэдээлэл нь танай объектын боломжийг ойлгож, дараагийн алхмыг
            ярилцахад тусална.
          </p>
        </div>
        <div className={styles.conversionGrid}>
          <article>
            <span>01</span>
            <h3>Байршил ба объект</h3>
            <p>
              Аймаг, хот, дүүрэг, хаяг болон барилгын одоогийн ашиглалтын
              зориулалт.
            </p>
          </article>
          <article>
            <span>02</span>
            <h3>Талбай ба орчин</h3>
            <p>
              Барилгын болон газрын талбай, давхрын тоо, авто зогсоолын
              мэдээлэл.
            </p>
          </article>
          <article>
            <span>03</span>
            <h3>Зураг ба холбоо</h3>
            <p>Объектын гадна, дотор зураг болон тантай холбогдох мэдээлэл.</p>
          </article>
        </div>
      </section>
    </MallShell>
  );
}
