import { useRef, useState } from "react";
import type { CSSProperties } from "react";
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { money } from "../../lib/format";
import { useStore } from "./StoreContext";
import type { ProductSummary } from "./types";

const stories = [
  {
    id: "desk", title: "给书桌留点白", link: "选购书桌好物",
    copy: ["一盏灯，几件常用的器物，", "留一方安静的桌面。"],
    description: "日光穿过枝叶，照亮原木桌上的台灯、花器和键盘",
    category: null,
    points: [
      { code: "06", x: 54.9, y: 25, mx: 28, my: 59 },
      { code: "05", x: 79.6, y: 51, mx: 71, my: 73 },
      { code: "01", x: 73, y: 72, mx: 58, my: 84 },
    ],
  },
  {
    id: "breakfast", title: "早餐，慢慢吃", link: "选购餐桌器物",
    copy: ["给咖啡留一点时间，", "也给自己留一点。"],
    description: "亚麻桌布上摆着陶瓷杯、面包、鲜橙与玻璃冷水壶",
    category: "kitchen-table",
    points: [
      { code: "11", x: 53, y: 51, mx: 25, my: 74 },
      { code: "13", x: 72, y: 81, mx: 52, my: 87 },
      { code: "12", x: 91, y: 31, mx: 80, my: 65 },
    ],
  },
  {
    id: "carry", title: "轻装去走走", link: "选购随行好物",
    copy: ["装好折伞和笔记本，", "出门去熟悉的小街走走。"],
    description: "帆布挎包、折伞和小本子放在窗边的长凳上",
    category: "carry-wear",
    points: [
      { code: "08", x: 70, y: 47, mx: 65, my: 74 },
      { code: "09", x: 41, y: 68, mx: 25, my: 82 },
    ],
  },
];

type Story = (typeof stories)[number];

function useStoryLink(story: Story) {
  const { categories } = useStore();
  if (story.id === "desk") return "/products?topic=desk";
  const group = categories.find((category) => category.slug === story.category);
  return group ? `/products?categoryId=${group.id}` : "/products";
}

export function Cover({ products, onPick }: {
  products: ProductSummary[];
  onPick: (id: number, trigger: HTMLElement) => void;
}) {
  const [current, setCurrent] = useState(0);
  const story = stories[current];
  const href = useStoryLink(story);
  const start = useRef<{ x: number; y: number } | null>(null);

  function advance(step: number) {
    setCurrent((i) => (i + step + stories.length) % stories.length);
  }

  return (
    <section
      className="cover"
      aria-label="生活场景"
      aria-roledescription="轮播图"
      onTouchStart={(event) => {
        const finger = event.touches[0];
        start.current = { x: finger.clientX, y: finger.clientY };
      }}
      onTouchEnd={(event) => {
        if (!start.current) return;
        const finger = event.changedTouches[0];
        const dx = finger.clientX - start.current.x;
        const dy = finger.clientY - start.current.y;
        if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.5) advance(dx < 0 ? 1 : -1);
        start.current = null;
      }}
    >
      <div key={story.id} className={`cover-scene scene-${story.id}`}>
        <div className="cover-photo" role="img" aria-label={story.description} />
        {story.points.map(({ code, x, y, mx, my }) => {
          const item = products.find((p) => p.spuCode === "LM-SPU-" + code);
          if (!item || item.totalStock <= 0) return null;
          return (
            <button
              key={code}
              className="cover-pin"
              type="button"
              data-pick-id={item.id}
              data-pick-entry="pin"
              style={{ "--x": x + "%", "--y": y + "%", "--mx": mx + "%", "--my": my + "%" } as CSSProperties}
              aria-label={`选购${item.title}，${money(item.minPriceCents)}${item.minPriceCents < item.maxPriceCents ? "起" : ""}`}
              aria-haspopup="dialog"
              onClick={(event) => onPick(item.id, event.currentTarget)}
            >
              <span className="pin-caption">{item.title}　{money(item.minPriceCents).replace(/\.00$/, "")}
                {item.minPriceCents < item.maxPriceCents && " 起"}
              </span>
            </button>
          );
        })}
      </div>
      <div className="lm-container cover-inner">
        <div aria-live="polite" aria-atomic="true" className="cover-copy">
          <h1>{story.title}</h1>
          <p>{story.copy[0]}<span>{story.copy[1]}</span></p>
          <Link className="cover-link" to={href}>
            {story.link}<ArrowRight size={18} strokeWidth={1.5} aria-hidden="true" />
          </Link>
        </div>
        <div className="cover-controls">
          <div className="cover-index" aria-label={`第 ${current + 1} 幅，共 ${stories.length} 幅`}>
            0{current + 1}
            <div className="cover-track">
              {stories.map(({ id, title }, i) => (
                <button key={id} type="button" aria-label={`切换至${title}`}
                  aria-current={current === i ? "true" : undefined} onClick={() => setCurrent(i)} />
              ))}
            </div>
            0{stories.length}
          </div>
          <div className="cover-arrows">
            <button type="button" aria-label="上一个场景" onClick={() => advance(-1)}><ChevronLeft /></button>
            <button type="button" aria-label="下一个场景" onClick={() => advance(1)}><ChevronRight /></button>
          </div>
        </div>
      </div>
    </section>
  );
}

function StoryLink({ story }: { story: Story }) {
  const href = useStoryLink(story);
  return (
    <Link className={`story scene-${story.id}`} to={href}>
      <div className="story-image"><div className="cover-photo" /></div>
      <div className="story-text">
        <div><h3>{story.title}</h3><p>{story.copy}</p></div>
        <ArrowRight strokeWidth={1.4} aria-hidden="true" />
      </div>
    </Link>
  );
}

export function MoreStories() {
  return (
    <section className="lm-container home-section" aria-labelledby="home-stories">
      <h2 id="home-stories">生活灵感</h2>
      <div className="home-stories">
        {stories.slice(1).map((story) => <StoryLink key={story.id} story={story} />)}
      </div>
    </section>
  );
}
