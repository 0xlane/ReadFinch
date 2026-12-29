import { createRef, PureComponent } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { rememberReadingSelection } from "./reading-selection";

const components: Components = {
  a: ({ children }) => <span className="text-link">{children}</span>,
  img: () => null,
  table: ({ children }) => (
    <div className="markdown-table">
      <table>{children}</table>
    </div>
  ),
};

type Props = { text: string; source: string; finished: boolean };
type Restore = ReturnType<typeof rememberReadingSelection>;

// Markdown can turn a plain text node into several formatted nodes when a
// delimiter arrives. Snapshot the native selection before React updates them.
export class MarkdownAnswer extends PureComponent<Props, object, Restore> {
  private readonly area = createRef<HTMLDivElement>();

  getSnapshotBeforeUpdate(previous: Props) {
    if (
      previous.finished ||
      previous.source !== this.props.source ||
      !this.props.text.startsWith(previous.text)
    )
      return null;
    return rememberReadingSelection(this.area.current!) ?? null;
  }

  componentDidUpdate(_previous: Props, _state: object, restore?: Restore) {
    restore?.(this.area.current!);
  }

  render() {
    return (
      <div className="markdown" ref={this.area}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          skipHtml
          components={components}
        >
          {this.props.text}
        </ReactMarkdown>
        {!this.props.finished && <span className="stream-caret" />}
      </div>
    );
  }
}
