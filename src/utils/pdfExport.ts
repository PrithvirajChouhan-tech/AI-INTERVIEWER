/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { jsPDF } from "jspdf";
import { Session, DomainType } from "../types";

export function exportSessionToPDF(session: Session) {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const domainNames: Record<DomainType, string> = {
    software_engineering: "Software Engineering & Systems",
    hr_behavioral: "HR, Cultural Fit & Behavioral",
    product_management: "Product Strategy & Management",
    finance_business: "Finance & Business Strategy",
    pitch_presentation: "Startup & Innovation Pitching",
  };

  const domainName = domainNames[session.domain] || session.domain;
  const sessionDate = new Date(session.createdAt).toLocaleDateString([], {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  let pageY = 20;
  const marginX = 20;
  const pageWidth = 210;
  const pageHeight = 297;
  const contentWidth = pageWidth - 2 * marginX;

  // Render a nice colored banner on current page
  const drawPageHeader = (pageNum: number) => {
    // Header Banner block (deep sky cyan gradient placeholder)
    doc.setFillColor(14, 165, 233); // sky-500
    doc.rect(0, 0, pageWidth, 12, "F");
    doc.setFillColor(12, 74, 110); // slate-900 / brand-900
    doc.rect(0, 12, pageWidth, 4, "F");

    // Header label
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    doc.text("AI INTERVIEWER — PRACTICE LABS REPORT", marginX, 8);
    doc.text(`PAGE ${pageNum}`, pageWidth - marginX - 10, 8);
  };

  const drawPageFooter = (pageNum: number) => {
    doc.setDrawColor(229, 229, 229);
    doc.line(marginX, pageHeight - 15, pageWidth - marginX, pageHeight - 15);

    doc.setFont("Helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(115, 115, 115);
    doc.text(
      "AI Speech Evaluator © 2026. All rights reserved. Self-assessments are privately generated.",
      marginX,
      pageHeight - 10
    );
    doc.text(`Generated: ${sessionDate}`, pageWidth - marginX - 45, pageHeight - 10);
  };

  let currentPage = 1;
  drawPageHeader(currentPage);

  // Cover / Header Text
  doc.setFont("Helvetica", "bold");
  doc.setFontSize(22);
  doc.setTextColor(12, 74, 110); // sky dark
  doc.text("EVALUATION STATEMENT", marginX, pageY + 10);
  pageY += 14;

  // Session metadata box
  doc.setFillColor(248, 250, 252); // soft grey-blue slate-50
  doc.setDrawColor(241, 245, 249);
  doc.rect(marginX, pageY, contentWidth, 32, "FD");

  doc.setFont("Helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(51, 65, 85);
  doc.text("Domain Practiced:", marginX + 6, pageY + 8);
  doc.setFont("Helvetica", "normal");
  doc.text(domainName, marginX + 42, pageY + 8);

  doc.setFont("Helvetica", "bold");
  doc.text("Session Date:", marginX + 6, pageY + 15);
  doc.setFont("Helvetica", "normal");
  doc.text(sessionDate, marginX + 42, pageY + 15);

  doc.setFont("Helvetica", "bold");
  doc.text("Questions Completed:", marginX + 6, pageY + 22);
  doc.setFont("Helvetica", "normal");
  const answeredCount = session.questions.filter((q) => q.completed).length;
  doc.text(`${answeredCount} of ${session.questions.length}`, marginX + 44, pageY + 22);

  doc.setFont("Helvetica", "bold");
  doc.text("Status:", marginX + 6, pageY + 28);
  doc.setTextColor(16, 185, 129); // emerald-500
  doc.text(session.completed ? "Fully Evaluated [PASS]" : "Ongoing Practice Session", marginX + 42, pageY + 28);

  pageY += 38;

  // Render Overall scores if has
  if (session.overallScores) {
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(13);
    doc.setTextColor(12, 74, 110);
    doc.text("OVERALL COMMUNICATIONS PROFILE", marginX, pageY);
    pageY += 8;

    // Draw Score blocks side-by-side
    const scores = session.overallScores;
    const blocks = [
      { label: "Confidence", score: scores.confidence },
      { label: "Clarity", score: scores.clarity },
      { label: "Technical", score: scores.accuracy },
      { label: "Tone Accuracy", score: scores.tone },
      { label: "Speed cadence", score: scores.speed },
    ];
    if (scores.posture !== undefined) {
      blocks.push({ label: "Presence/Posture", score: scores.posture });
    }

    const blockWidth = contentWidth / blocks.length;
    blocks.forEach((b, index) => {
      const bx = marginX + index * blockWidth;
      doc.setFillColor(240, 249, 255); // brand-50 sky
      doc.setDrawColor(186, 230, 253); // sky-200
      doc.rect(bx + 1, pageY, blockWidth - 2, 20, "FD");

      doc.setFont("Helvetica", "bold");
      doc.setFontSize(14);
      doc.setTextColor(3, 105, 161); // sky-700
      doc.text(`${b.score}/10`, bx + blockWidth / 2, pageY + 9, { align: "center" });

      doc.setFont("Helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(b.label, bx + blockWidth / 2, pageY + 15, { align: "center" });
    });

    pageY += 27;
  }

  // Draw Specific questions
  doc.setFont("Helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(12, 74, 110);
  doc.text("INDIVIDUAL PERFORMANCE DETAIL", marginX, pageY);
  pageY += 8;

  session.questions.forEach((q, qIndex) => {
    // Check if space left for next block, else page transition
    if (pageY > pageHeight - 50) {
      drawPageFooter(currentPage);
      doc.addPage();
      currentPage++;
      drawPageHeader(currentPage);
      pageY = 25;
    }

    doc.setFont("Helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(12, 74, 110);
    doc.text(`Question ${qIndex + 1}: ${q.questionText.slice(0, 80)}${q.questionText.length > 80 ? "..." : ""}`, marginX, pageY);
    pageY += 6;

    if (!q.completed) {
      doc.setFont("Helvetica", "italic");
      doc.setFontSize(9.5);
      doc.setTextColor(115, 115, 115);
      doc.text("[Student skipped or did not answer this question]", marginX + 4, pageY);
      pageY += 10;
      return;
    }

    // Output Transcript box
    doc.setFillColor(252, 252, 253);
    doc.setDrawColor(241, 245, 249);
    doc.rect(marginX, pageY, contentWidth, 34, "FD");

    // Title for transcript
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text("YOUR VERBAL TRANSCRIPT (INCLUDES FILLER HIGHLIGHTS):", marginX + 4, pageY + 5);

    doc.setFont("Helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(38, 38, 38);
    const transcriptText = q.userAnswer || "";
    const lines = doc.splitTextToSize(transcriptText, contentWidth - 8);
    let ty = pageY + 11;
    // Limit to 4 lines in the cover report card or adjust height dynamically
    lines.slice(0, 4).forEach((line: string) => {
      doc.text(line, marginX + 4, ty);
      ty += 4.5;
    });

    pageY += 40;

    // Show metrics
    if (q.scores) {
      if (pageY > pageHeight - 65) {
        drawPageFooter(currentPage);
        doc.addPage();
        currentPage++;
        drawPageHeader(currentPage);
        pageY = 25;
      }

      doc.setFont("Helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(12, 74, 110);
      doc.text("DIMENSIONAL FEEDBACK BREAKDOWN:", marginX, pageY);
      pageY += 5;

      const items = [
        { name: "Confidence", target: q.scores.confidence },
        { name: "Clarity", target: q.scores.clarity },
        { name: "Accuracy", target: q.scores.accuracy },
        { name: "Auditory Tone", target: q.scores.tone },
        { name: "Pacing (WPM)", target: q.scores.speed },
      ];

      if (q.posture) {
        items.push({
          name: "Body Gestures",
          target: {
            score: q.posture.postureScore,
            comment: q.posture.postureComment,
          }
        });
      }

      items.forEach((item) => {
        doc.setFont("Helvetica", "bold");
        doc.setFontSize(8.5);
        doc.setTextColor(64, 64, 64);
        doc.text(`• ${item.name}:`, marginX + 2, pageY);

        doc.setFont("Helvetica", "bold");
        doc.setTextColor(14, 165, 233);
        doc.text(`${item.target?.score || 0}/10`, marginX + 32, pageY);

        doc.setFont("Helvetica", "normal");
        doc.setTextColor(115, 115, 115);
        const commentLine = doc.splitTextToSize(item.target?.comment || "", contentWidth - 45);
        doc.text(commentLine[0] || "", marginX + 44, pageY);
        pageY += 4.5;
      });

      pageY += 4;
    }

    // Show Actionable improvement suggestions
    if (q.suggestions && q.suggestions.length > 0) {
      if (pageY > pageHeight - 40) {
        drawPageFooter(currentPage);
        doc.addPage();
        currentPage++;
        drawPageHeader(currentPage);
        pageY = 25;
      }

      doc.setFont("Helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(12, 74, 110);
      doc.text("ACTIONABLE RECOVERY SUGGESTIONS:", marginX, pageY);
      pageY += 5;

      doc.setFont("Helvetica", "normal");
      doc.setFontSize(8.5);
      doc.setTextColor(64, 64, 64);
      q.suggestions.forEach((s) => {
        const textToDraw = `[${s.metric}] ${s.tip}`;
        const suggestLines = doc.splitTextToSize(textToDraw, contentWidth - 6);
        doc.text(`- ${suggestLines[0]}`, marginX + 4, pageY);
        pageY += 4.5;
        if (suggestLines[1]) {
          doc.text(`  ${suggestLines[1]}`, marginX + 4, pageY);
          pageY += 4.5;
        }
      });

      pageY += 3;
    }

    // Show Ideal answers
    if (q.modelAnswer) {
      if (pageY > pageHeight - 60) {
        drawPageFooter(currentPage);
        doc.addPage();
        currentPage++;
        drawPageHeader(currentPage);
        pageY = 25;
      }

      doc.setFont("Helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(12, 74, 110);
      doc.text("IDEAL RECOMMENDED MODEL RESPONSE:", marginX, pageY);
      pageY += 5;

      doc.setFillColor(245, 247, 250); // grey tone background
      doc.setDrawColor(229, 231, 235);
      const modelLines = doc.splitTextToSize(q.modelAnswer, contentWidth - 8);
      const boxHeight = modelLines.length * 4.2 + 8;

      if (pageY + boxHeight > pageHeight - 20) {
        drawPageFooter(currentPage);
        doc.addPage();
        currentPage++;
        drawPageHeader(currentPage);
        pageY = 25;
      }

      doc.rect(marginX, pageY, contentWidth, boxHeight, "FD");

      doc.setFont("Helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(75, 85, 99);
      let myY = pageY + 5;
      modelLines.forEach((mline: string) => {
        doc.text(mline, marginX + 4, myY);
        myY += 4.2;
      });

      pageY += boxHeight + 10;
    }
  });

  drawPageFooter(currentPage);

  // Save the PDF locally trigger download
  doc.save(`AI_Interviewer_Report_${session.id.slice(0, 6)}.pdf`);
}
